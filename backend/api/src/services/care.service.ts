// The clinician's side of the loop: answering the queue, sending instructions and check-in calls
// through CareLoop, the patient chart with its timeline, staff tasks, and the numbers that show
// whether the loop is closing. Plus the patient's view of the same records.
import mongoose from 'mongoose';
import { AppError } from '../middleware/errorHandler';
import { Appointment } from '../models/Appointment';
import { Caregiver } from '../models/Caregiver';
import { Consent, type ConsentPurpose } from '../models/Consent';
import { Doctor } from '../models/Doctor';
import { Escalation } from '../models/Escalation';
import { HealthUpdate } from '../models/HealthUpdate';
import { Interaction } from '../models/Interaction';
import {
  OPEN_OUTREACH_STATUSES,
  OUTREACH_STATUSES,
  Outreach,
  type OutreachCategory,
  type OutreachKind,
  type OutreachStatus,
} from '../models/Outreach';
import { Patient } from '../models/Patient';
import { Task } from '../models/Task';
import { User } from '../models/User';
import { buildPaginationMeta, parsePagination } from '../utils/schedule';
import { placeDueCalls } from '../voice/telephony';
import { recordAuditLog, type AuditEvent } from './audit.service';

type RequestMeta = Pick<AuditEvent, 'ipAddress' | 'userAgent'>;

const HOUR = 60 * 60 * 1000;
const OUTREACH_WINDOW_MS = 72 * HOUR;
const PATIENT_NAME = {
  path: 'patientId',
  select: 'userId preferredLanguage timezone',
  populate: { path: 'userId', select: 'name phone email' },
};

function assertObjectId(value: string, label: string): void {
  if (!mongoose.Types.ObjectId.isValid(value)) {
    throw new AppError(400, `Invalid ${label} identifier`, 'INVALID_ID');
  }
}

// A clinic may only open a chart for someone it has actually dealt with.
async function assertClinicPatient(clinicId: string, patientId: string): Promise<void> {
  assertObjectId(patientId, 'patient');
  const [appointment, escalation, update] = await Promise.all([
    Appointment.exists({ clinicId, patientId }),
    Escalation.exists({ clinicId, patientId }),
    HealthUpdate.exists({ clinicId, patientId }),
  ]);
  if (!appointment && !escalation && !update) {
    throw new AppError(404, 'Patient not found in your clinic', 'NOT_FOUND');
  }
}

const CONSENT_FOR: Record<OutreachKind, (category: OutreachCategory) => ConsentPurpose | null> = {
  FOLLOW_UP: () => 'FOLLOW_UP_CALLS',
  APPOINTMENT_REMINDER: () => 'APPOINTMENT_REMINDERS',
  INSTRUCTION: (category) =>
    category === 'PREPARATION' ? 'PREPARATION_INSTRUCTIONS' : 'ADMINISTRATIVE_UPDATES',
  // An answer to the patient's own question needs no separate permission.
  DOCTOR_REPLY: () => null,
};

const CONSENT_LABEL: Record<ConsentPurpose, string> = {
  APPOINTMENT_REMINDERS: 'appointment reminders',
  FOLLOW_UP_CALLS: 'follow-up calls',
  VOICE_RECORDING: 'saving call transcripts',
  PREPARATION_INSTRUCTIONS: 'preparation instructions',
  ADMINISTRATIVE_UPDATES: 'clinic updates',
};

export async function hasVoiceConsent(patientId: string, purpose: ConsentPurpose): Promise<boolean> {
  const granted = await Consent.exists({
    patientId,
    consentPurpose: purpose,
    communicationChannel: { $in: ['VOICE_CALL', 'BROWSER_VOICE'] },
    status: 'GRANTED',
  });
  return Boolean(granted);
}

// --- Pending response queue ---------------------------------------------------------------------

export async function respondToEscalation(
  actorUserId: string,
  clinicId: string,
  escalationId: string,
  input: { response: string; doctorId?: string; deliverByCall: boolean },
  meta: RequestMeta
) {
  assertObjectId(escalationId, 'escalation');
  const escalation = await Escalation.findOne({ _id: escalationId, clinicId });
  if (!escalation) throw new AppError(404, 'Item not found in your clinic queue', 'NOT_FOUND');

  let doctorId: mongoose.Types.ObjectId | null = null;
  if (input.doctorId) {
    assertObjectId(input.doctorId, 'doctor');
    const doctor = await Doctor.findOne({ _id: input.doctorId, clinicId }).select('_id').lean();
    if (!doctor) throw new AppError(404, 'Doctor not found in your clinic', 'NOT_FOUND');
    doctorId = doctor._id;
  }

  const now = new Date();
  escalation.response = input.response.trim();
  escalation.respondedByUserId = new mongoose.Types.ObjectId(actorUserId);
  escalation.respondedAt = now;
  escalation.acknowledgedByUserId = new mongoose.Types.ObjectId(actorUserId);
  escalation.status = 'RESOLVED';
  escalation.resolvedAt = now;

  if (input.deliverByCall) {
    // Any earlier undelivered answer to the same question is replaced, not read out twice.
    await Outreach.updateMany(
      { sourceEscalationId: escalation._id, status: { $in: OPEN_OUTREACH_STATUSES } },
      { $set: { status: 'CANCELLED' } }
    );
    const call = await Outreach.create({
      patientId: escalation.patientId,
      clinicId,
      doctorId,
      createdByUserId: actorUserId,
      kind: 'DOCTOR_REPLY',
      category: 'GENERAL',
      message: escalation.response,
      scheduledFor: now,
      expiresAt: new Date(now.getTime() + 7 * 24 * HOUR),
      status: 'DUE',
      sourceEscalationId: escalation._id,
    });
    escalation.responseOutreachId = call._id;
  }
  await escalation.save();
  if (input.deliverByCall) void placeDueCalls(escalation.patientId.toString());

  await recordAuditLog({
    actorUserId,
    actorRole: 'CLINIC_STAFF',
    action: 'ESCALATION_RESPONDED',
    resourceType: 'ESCALATION',
    resourceId: escalation._id.toString(),
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
    metadata: { clinicId, deliverByCall: input.deliverByCall },
  });
  return escalation.toObject();
}

// --- Calls placed through CareLoop --------------------------------------------------------------

export async function createOutreach(
  actorUserId: string,
  clinicId: string,
  input: {
    patientId: string;
    kind: 'INSTRUCTION' | 'FOLLOW_UP';
    category?: OutreachCategory;
    message?: string;
    questions?: string[];
    doctorId?: string;
    scheduledFor?: string;
    appointmentId?: string;
    shareWithCaregiver?: boolean;
  },
  meta: RequestMeta
) {
  await assertClinicPatient(clinicId, input.patientId);
  const category: OutreachCategory = input.kind === 'FOLLOW_UP' ? 'GENERAL' : (input.category ?? 'GENERAL');

  const purpose = CONSENT_FOR[input.kind](category);
  if (purpose && !(await hasVoiceConsent(input.patientId, purpose))) {
    throw new AppError(
      409,
      `This patient has not agreed to ${CONSENT_LABEL[purpose]} by voice call, so CareLoop cannot place this call.`,
      'CONSENT_REQUIRED',
      { consentPurpose: purpose }
    );
  }

  let doctorId: mongoose.Types.ObjectId | null = null;
  if (input.doctorId) {
    assertObjectId(input.doctorId, 'doctor');
    const doctor = await Doctor.findOne({ _id: input.doctorId, clinicId }).select('_id').lean();
    if (!doctor) throw new AppError(404, 'Doctor not found in your clinic', 'NOT_FOUND');
    doctorId = doctor._id;
  }
  let appointmentId: mongoose.Types.ObjectId | null = null;
  if (input.appointmentId) {
    assertObjectId(input.appointmentId, 'appointment');
    const appointment = await Appointment.findOne({
      _id: input.appointmentId,
      clinicId,
      patientId: input.patientId,
    })
      .select('_id')
      .lean();
    if (!appointment) throw new AppError(404, 'Appointment not found for this patient', 'NOT_FOUND');
    appointmentId = appointment._id;
  }

  const now = new Date();
  const scheduledFor = input.scheduledFor ? new Date(input.scheduledFor) : now;
  if (Number.isNaN(scheduledFor.getTime())) {
    throw new AppError(400, 'Invalid call time', 'INVALID_DATE');
  }
  if (scheduledFor.getTime() < now.getTime() - 60_000) {
    throw new AppError(400, 'The call time is in the past', 'INVALID_DATE');
  }
  const startsNow = scheduledFor.getTime() <= now.getTime() + 30_000;

  const call = await Outreach.create({
    patientId: input.patientId,
    clinicId,
    doctorId,
    createdByUserId: actorUserId,
    kind: input.kind,
    category,
    message: input.kind === 'FOLLOW_UP' ? '' : (input.message ?? '').trim(),
    questions: input.kind === 'FOLLOW_UP' ? (input.questions ?? []).map((q) => q.trim()).filter(Boolean) : [],
    scheduledFor: startsNow ? now : scheduledFor,
    expiresAt: new Date((startsNow ? now : scheduledFor).getTime() + OUTREACH_WINDOW_MS),
    status: startsNow ? 'DUE' : 'SCHEDULED',
    appointmentId,
    shareWithCaregiver: Boolean(input.shareWithCaregiver),
  });

  await recordAuditLog({
    actorUserId,
    actorRole: 'CLINIC_STAFF',
    action: 'OUTREACH_CREATED',
    resourceType: 'OUTREACH',
    resourceId: call._id.toString(),
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
    metadata: { clinicId, kind: call.kind, category: call.category, scheduledFor: call.scheduledFor },
  });
  if (startsNow) void placeDueCalls(input.patientId);
  return call.toObject();
}

export async function listClinicOutreach(clinicId: string, query: Record<string, unknown>) {
  const params = parsePagination(query);
  const filter: Record<string, unknown> = { clinicId };
  const view = typeof query.view === 'string' ? query.view : 'all';
  if (view === 'waiting') filter.status = { $in: OPEN_OUTREACH_STATUSES };
  else if (view === 'attention') filter.status = { $in: ['MISSED', 'NEEDS_CLARIFICATION'] };
  else if (view === 'done') filter.status = { $in: ['ACKNOWLEDGED', 'COMPLETED'] };
  else if (typeof query.status === 'string' && OUTREACH_STATUSES.includes(query.status as OutreachStatus)) {
    filter.status = query.status;
  }
  if (typeof query.patientId === 'string' && mongoose.Types.ObjectId.isValid(query.patientId)) {
    filter.patientId = query.patientId;
  }

  const [items, total] = await Promise.all([
    Outreach.find(filter)
      .populate(PATIENT_NAME)
      .populate('doctorId', 'name')
      .populate('healthUpdateId', 'answers flagged')
      .sort({ scheduledFor: -1 })
      .skip(params.skip)
      .limit(params.limit)
      .lean(),
    Outreach.countDocuments(filter),
  ]);
  return { items, pagination: buildPaginationMeta(total, params) };
}

export async function cancelOutreach(
  actorUserId: string,
  clinicId: string,
  outreachId: string,
  meta: RequestMeta
) {
  assertObjectId(outreachId, 'call');
  const call = await Outreach.findOneAndUpdate(
    { _id: outreachId, clinicId, status: { $in: OPEN_OUTREACH_STATUSES } },
    { $set: { status: 'CANCELLED' } },
    { new: true }
  ).lean();
  if (!call) {
    throw new AppError(409, 'This call has already been delivered or closed', 'INVALID_STATE_TRANSITION');
  }
  await recordAuditLog({
    actorUserId,
    actorRole: 'CLINIC_STAFF',
    action: 'OUTREACH_CANCELLED',
    resourceType: 'OUTREACH',
    resourceId: outreachId,
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
    metadata: { clinicId },
  });
  return call;
}

// A missed or confusing call can be tried again as a fresh one.
export async function retryOutreach(
  actorUserId: string,
  clinicId: string,
  outreachId: string,
  meta: RequestMeta
) {
  assertObjectId(outreachId, 'call');
  const previous = await Outreach.findOne({ _id: outreachId, clinicId, status: 'MISSED' }).lean();
  if (!previous) throw new AppError(409, 'Only a missed call can be placed again', 'INVALID_STATE_TRANSITION');
  if (previous.kind === 'APPOINTMENT_REMINDER') {
    throw new AppError(409, 'Reminders are placed automatically', 'INVALID_STATE_TRANSITION');
  }
  const now = new Date();
  const call = await Outreach.create({
    patientId: previous.patientId,
    clinicId,
    doctorId: previous.doctorId,
    createdByUserId: actorUserId,
    kind: previous.kind,
    category: previous.category,
    message: previous.message,
    questions: previous.questions,
    scheduledFor: now,
    expiresAt: new Date(now.getTime() + OUTREACH_WINDOW_MS),
    status: 'DUE',
    appointmentId: previous.appointmentId,
    sourceEscalationId: previous.sourceEscalationId,
    shareWithCaregiver: previous.shareWithCaregiver,
  });
  await recordAuditLog({
    actorUserId,
    actorRole: 'CLINIC_STAFF',
    action: 'OUTREACH_RETRIED',
    resourceType: 'OUTREACH',
    resourceId: call._id.toString(),
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
    metadata: { clinicId, previousOutreachId: outreachId },
  });
  void placeDueCalls(previous.patientId.toString());
  return call.toObject();
}

// --- Patient chart ------------------------------------------------------------------------------

export interface TimelineEntry {
  id: string;
  at: Date;
  type: 'HEALTH_UPDATE' | 'CALL' | 'APPOINTMENT' | 'CLINIC_CALL' | 'QUESTION';
  title: string;
  detail: string;
  tone: 'plain' | 'attention' | 'urgent' | 'good';
  data: Record<string, unknown>;
}

const OUTREACH_TITLES: Record<OutreachKind, string> = {
  INSTRUCTION: 'Instruction sent by call',
  DOCTOR_REPLY: 'Reply to patient’s question',
  FOLLOW_UP: 'Check-in call',
  APPOINTMENT_REMINDER: 'Appointment reminder',
};

async function buildTimeline(clinicId: string, patientId: string): Promise<TimelineEntry[]> {
  const [updates, calls, appointments, outreach, questions] = await Promise.all([
    HealthUpdate.find({ patientId, clinicId }).sort({ createdAt: -1 }).limit(40).lean(),
    Interaction.find({ patientId, clinicId })
      .sort({ startedAt: -1 })
      .limit(30)
      .lean(),
    Appointment.find({ patientId, clinicId })
      .populate('doctorId', 'name')
      .populate('serviceId', 'name')
      .sort({ appointmentDate: -1 })
      .limit(30)
      .lean(),
    Outreach.find({ patientId, clinicId }).populate('doctorId', 'name').sort({ scheduledFor: -1 }).limit(30).lean(),
    Escalation.find({ patientId, clinicId }).sort({ createdAt: -1 }).limit(30).lean(),
  ]);

  const entries: TimelineEntry[] = [];
  for (const u of updates) {
    entries.push({
      id: `update-${u._id}`,
      at: u.createdAt,
      type: 'HEALTH_UPDATE',
      title:
        u.source === 'CLINIC_NOTE'
          ? 'Clinic note'
          : u.source === 'FOLLOW_UP_CALL'
            ? 'Check-in answers'
            : 'Patient-reported update',
      detail: u.summary,
      tone: u.flagged ? 'urgent' : u.reviewedAt || u.source === 'CLINIC_NOTE' ? 'plain' : 'attention',
      data: {
        healthUpdateId: u._id,
        source: u.source,
        symptoms: u.symptoms,
        answers: u.answers,
        flagged: u.flagged,
        reviewedAt: u.reviewedAt,
      },
    });
  }
  for (const c of calls) {
    entries.push({
      id: `call-${c._id}`,
      at: c.startedAt,
      type: 'CALL',
      title:
        c.direction === 'OUTBOUND'
          ? c.channel === 'PHONE'
            ? 'CareLoop phoned the patient'
            : 'CareLoop called the patient'
          : 'Patient called CareLoop',
      detail: c.summary,
      tone: 'plain',
      data: {
        channel: c.channel,
        durationMs: c.durationMs,
        turnCount: c.turnCount,
        language: c.language,
        agents: c.agents,
        steps: c.steps,
        outcomes: c.outcomes,
        transcript: c.transcript,
      },
    });
  }
  for (const a of appointments) {
    entries.push({
      id: `appointment-${a._id}`,
      at: a.appointmentDate,
      type: 'APPOINTMENT',
      title: `${(a.serviceId as any)?.name ?? 'Appointment'} with ${(a.doctorId as any)?.name ?? 'doctor'}`,
      detail: a.reason || '',
      tone: a.status === 'COMPLETED' || a.status === 'CONFIRMED' ? 'good' : 'plain',
      data: { appointmentId: a._id, status: a.status, timezone: a.timezone },
    });
  }
  for (const o of outreach) {
    entries.push({
      id: `outreach-${o._id}`,
      at: o.deliveredAt ?? o.scheduledFor,
      type: 'CLINIC_CALL',
      title: OUTREACH_TITLES[o.kind],
      detail: o.kind === 'FOLLOW_UP' ? o.questions.join(' ') : o.message,
      tone:
        o.status === 'MISSED' || o.status === 'NEEDS_CLARIFICATION'
          ? 'attention'
          : o.status === 'ACKNOWLEDGED' || o.status === 'COMPLETED'
            ? 'good'
            : 'plain',
      data: {
        outreachId: o._id,
        status: o.status,
        kind: o.kind,
        comprehension: o.comprehension,
        patientResponse: o.patientResponse,
        doctor: (o.doctorId as any)?.name ?? null,
      },
    });
  }
  for (const q of questions) {
    entries.push({
      id: `question-${q._id}`,
      at: q.createdAt,
      type: 'QUESTION',
      title:
        q.reasonCategory === 'EMERGENCY'
          ? 'Emergency wording on a call'
          : q.reasonCategory === 'URGENT_SYMPTOMS'
            ? 'Urgent symptoms reported'
            : q.reasonCategory === 'STAFF_REQUEST'
              ? 'Asked for staff'
              : 'Question for the clinic',
      detail: q.patientQuestion || q.summary,
      tone:
        q.urgency === 'EMERGENCY' || q.urgency === 'HIGH'
          ? 'urgent'
          : q.status === 'RESOLVED'
            ? 'plain'
            : 'attention',
      data: {
        escalationId: q._id,
        status: q.status,
        urgency: q.urgency,
        response: q.response,
        respondedAt: q.respondedAt,
      },
    });
  }
  return entries.sort((a, b) => b.at.getTime() - a.at.getTime()).slice(0, 120);
}

export async function getPatientChart(clinicId: string, patientId: string) {
  await assertClinicPatient(clinicId, patientId);
  const [patient, consents, caregivers, timeline, openTasks] = await Promise.all([
    Patient.findById(patientId).populate('userId', 'name email phone').lean(),
    Consent.find({ patientId }).lean(),
    Caregiver.find({ patientId, status: 'AUTHORIZED' }).sort({ authorizedAt: 1 }).lean(),
    buildTimeline(clinicId, patientId),
    Task.find({ clinicId, patientId, status: 'OPEN' }).sort({ dueAt: 1 }).lean(),
  ]);
  if (!patient) throw new AppError(404, 'Patient not found', 'NOT_FOUND');
  return { patient, consents, caregivers, timeline, openTasks };
}

export async function addClinicNote(
  actorUserId: string,
  clinicId: string,
  patientId: string,
  summary: string,
  meta: RequestMeta
) {
  await assertClinicPatient(clinicId, patientId);
  const note = await HealthUpdate.create({
    patientId,
    clinicId,
    source: 'CLINIC_NOTE',
    summary: summary.trim(),
    recordedByUserId: actorUserId,
    reviewedAt: new Date(),
    reviewedByUserId: actorUserId,
  });
  await recordAuditLog({
    actorUserId,
    actorRole: 'CLINIC_STAFF',
    action: 'CLINIC_NOTE_ADDED',
    resourceType: 'HEALTH_UPDATE',
    resourceId: note._id.toString(),
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
    metadata: { clinicId },
  });
  return note.toObject();
}

export async function markHealthUpdateReviewed(
  actorUserId: string,
  clinicId: string,
  healthUpdateId: string,
  meta: RequestMeta
) {
  assertObjectId(healthUpdateId, 'health update');
  const update = await HealthUpdate.findOneAndUpdate(
    { _id: healthUpdateId, clinicId },
    { $set: { reviewedAt: new Date(), reviewedByUserId: actorUserId } },
    { new: true }
  ).lean();
  if (!update) throw new AppError(404, 'Update not found in your clinic', 'NOT_FOUND');
  await recordAuditLog({
    actorUserId,
    actorRole: 'CLINIC_STAFF',
    action: 'HEALTH_UPDATE_REVIEWED',
    resourceType: 'HEALTH_UPDATE',
    resourceId: healthUpdateId,
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
    metadata: { clinicId },
  });
  return update;
}

export async function listClinicHealthUpdates(clinicId: string, query: Record<string, unknown>) {
  const params = parsePagination(query);
  const filter: Record<string, unknown> = { clinicId, source: { $ne: 'CLINIC_NOTE' } };
  if (query.unreviewed === 'true') filter.reviewedAt = null;
  const [items, total] = await Promise.all([
    HealthUpdate.find(filter)
      .populate(PATIENT_NAME)
      .sort({ flagged: -1, createdAt: -1 })
      .skip(params.skip)
      .limit(params.limit)
      .lean(),
    HealthUpdate.countDocuments(filter),
  ]);
  return { items, pagination: buildPaginationMeta(total, params) };
}

// --- Staff tasks --------------------------------------------------------------------------------

export async function listClinicTasks(clinicId: string, query: Record<string, unknown>) {
  const filter: Record<string, unknown> = { clinicId };
  if (query.status === 'OPEN' || query.status === 'DONE') filter.status = query.status;
  const items = await Task.find(filter)
    .populate(PATIENT_NAME)
    .populate('assignedToUserId', 'name')
    .sort({ status: -1, dueAt: 1, createdAt: -1 })
    .limit(100)
    .lean();
  return { items };
}

export async function listClinicStaff(clinicId: string) {
  return User.find({ clinicId, role: 'CLINIC_STAFF', status: 'ACTIVE' }).select('name email').sort({ name: 1 }).lean();
}

export async function createClinicTask(
  actorUserId: string,
  clinicId: string,
  input: { title: string; note?: string; patientId?: string; dueAt?: string; assignedToUserId?: string },
  meta: RequestMeta
) {
  if (input.patientId) await assertClinicPatient(clinicId, input.patientId);
  let assignee: mongoose.Types.ObjectId | null = null;
  if (input.assignedToUserId) {
    assertObjectId(input.assignedToUserId, 'staff member');
    const staff = await User.findOne({ _id: input.assignedToUserId, clinicId, role: 'CLINIC_STAFF' })
      .select('_id')
      .lean();
    if (!staff) throw new AppError(404, 'Staff member not found in your clinic', 'NOT_FOUND');
    assignee = staff._id;
  }
  const dueAt = input.dueAt ? new Date(input.dueAt) : null;
  if (dueAt && Number.isNaN(dueAt.getTime())) throw new AppError(400, 'Invalid due date', 'INVALID_DATE');

  const task = await Task.create({
    clinicId,
    patientId: input.patientId ?? null,
    title: input.title.trim(),
    note: (input.note ?? '').trim(),
    dueAt,
    assignedToUserId: assignee,
    createdByUserId: actorUserId,
  });
  await recordAuditLog({
    actorUserId,
    actorRole: 'CLINIC_STAFF',
    action: 'TASK_CREATED',
    resourceType: 'TASK',
    resourceId: task._id.toString(),
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
    metadata: { clinicId },
  });
  return task.toObject();
}

export async function setClinicTaskStatus(
  actorUserId: string,
  clinicId: string,
  taskId: string,
  status: 'OPEN' | 'DONE',
  meta: RequestMeta
) {
  assertObjectId(taskId, 'task');
  const task = await Task.findOneAndUpdate(
    { _id: taskId, clinicId },
    {
      $set:
        status === 'DONE'
          ? { status, completedAt: new Date(), completedByUserId: actorUserId }
          : { status, completedAt: null, completedByUserId: null },
    },
    { new: true }
  ).lean();
  if (!task) throw new AppError(404, 'Task not found in your clinic', 'NOT_FOUND');
  await recordAuditLog({
    actorUserId,
    actorRole: 'CLINIC_STAFF',
    action: 'TASK_STATUS_UPDATED',
    resourceType: 'TASK',
    resourceId: taskId,
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
    metadata: { clinicId, status },
  });
  return task;
}

// --- What needs a person today ------------------------------------------------------------------

export async function getClinicCareSummary(clinicId: string) {
  const [
    openQueue,
    urgentQueue,
    missedCalls,
    needsClarification,
    waitingCalls,
    unreviewedUpdates,
    openTasks,
    queuePreview,
    updatePreview,
    attentionCalls,
  ] = await Promise.all([
    Escalation.countDocuments({ clinicId, status: { $ne: 'RESOLVED' } }),
    Escalation.countDocuments({ clinicId, status: { $ne: 'RESOLVED' }, urgency: { $in: ['HIGH', 'EMERGENCY'] } }),
    Outreach.countDocuments({ clinicId, status: 'MISSED' }),
    Outreach.countDocuments({ clinicId, status: 'NEEDS_CLARIFICATION' }),
    Outreach.countDocuments({ clinicId, status: { $in: OPEN_OUTREACH_STATUSES } }),
    HealthUpdate.countDocuments({ clinicId, reviewedAt: null, source: { $ne: 'CLINIC_NOTE' } }),
    Task.countDocuments({ clinicId, status: 'OPEN' }),
    Escalation.find({ clinicId, status: { $ne: 'RESOLVED' } })
      .populate(PATIENT_NAME)
      .sort({ createdAt: -1 })
      .limit(30)
      .lean(),
    HealthUpdate.find({ clinicId, reviewedAt: null, source: { $ne: 'CLINIC_NOTE' } })
      .populate(PATIENT_NAME)
      .sort({ flagged: -1, createdAt: -1 })
      .limit(5)
      .lean(),
    Outreach.find({ clinicId, status: { $in: ['MISSED', 'NEEDS_CLARIFICATION'] } })
      .populate(PATIENT_NAME)
      .sort({ updatedAt: -1 })
      .limit(5)
      .lean(),
  ]);

  const rank: Record<string, number> = { EMERGENCY: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };
  const queue = queuePreview
    .sort((a, b) => rank[a.urgency] - rank[b.urgency] || b.createdAt.getTime() - a.createdAt.getTime())
    .slice(0, 5);

  return {
    counts: {
      openQueue,
      urgentQueue,
      missedCalls,
      needsClarification,
      waitingCalls,
      unreviewedUpdates,
      openTasks,
    },
    queue,
    healthUpdates: updatePreview,
    attentionCalls,
  };
}

// --- Analytics ----------------------------------------------------------------------------------

const DAY = 24 * HOUR;

export async function getCareAnalytics(clinicId: string | null, days: number) {
  const span = Math.min(Math.max(Math.floor(days) || 14, 7), 90);
  const since = new Date(Date.now() - span * DAY);
  const scope: Record<string, unknown> = clinicId ? { clinicId: new mongoose.Types.ObjectId(clinicId) } : {};

  const [calls, outreachByStatus, escalations, responseTimes, perDay] = await Promise.all([
    Interaction.find({ ...scope, startedAt: { $gte: since } })
      .select('direction durationMs turnCount outcomes steps language startedAt')
      .lean(),
    Outreach.aggregate<{ _id: string; count: number }>([
      { $match: { ...scope, scheduledFor: { $gte: since } } },
      { $group: { _id: '$status', count: { $sum: 1 } } },
    ]),
    Escalation.find({ ...scope, createdAt: { $gte: since } }).select('status urgency reasonCategory').lean(),
    Escalation.find({ ...scope, respondedAt: { $ne: null, $gte: since } })
      .select('createdAt respondedAt')
      .lean(),
    Interaction.aggregate<{ _id: { day: string; direction: string }; count: number }>([
      { $match: { ...scope, startedAt: { $gte: since } } },
      {
        $group: {
          _id: {
            day: { $dateToString: { format: '%Y-%m-%d', date: '$startedAt' } },
            direction: '$direction',
          },
          count: { $sum: 1 },
        },
      },
    ]),
  ]);

  const outcomeCount = (type: string) =>
    calls.reduce((sum, c) => sum + c.outcomes.filter((o) => o.type === type).length, 0);
  const escalatedCalls = calls.filter((c) =>
    c.outcomes.some((o) =>
      ['QUESTION_FOR_CLINIC', 'STAFF_HELP_REQUESTED', 'EMERGENCY_GUIDANCE', 'MESSAGE_NEEDS_CLARIFICATION'].includes(o.type)
    )
  ).length;
  const checks = calls.flatMap((c) => c.steps.filter((s) => s.agent === 'VERIFICATION'));
  const toolSteps = calls.flatMap((c) => c.steps.filter((s) => s.agent !== 'VERIFICATION'));

  const status = Object.fromEntries(outreachByStatus.map((s) => [s._id, s.count])) as Record<string, number>;
  const delivered = (status.ACKNOWLEDGED ?? 0) + (status.COMPLETED ?? 0) + (status.NEEDS_CLARIFICATION ?? 0);
  const missed = status.MISSED ?? 0;

  const waits = responseTimes
    .map((e) => e.respondedAt!.getTime() - e.createdAt.getTime())
    .sort((a, b) => a - b);
  const median = waits.length ? waits[Math.floor(waits.length / 2)] : null;

  const series = Array.from({ length: span }, (_, i) => {
    const date = new Date(Date.now() - (span - 1 - i) * DAY).toISOString().slice(0, 10);
    const count = (direction: string) =>
      perDay.find((d) => d._id.day === date && d._id.direction === direction)?.count ?? 0;
    return { date, inbound: count('INBOUND'), outbound: count('OUTBOUND') };
  });

  const languages: Record<string, number> = {};
  for (const c of calls) languages[c.language] = (languages[c.language] ?? 0) + 1;

  return {
    days: span,
    series,
    calls: {
      total: calls.length,
      inbound: calls.filter((c) => c.direction === 'INBOUND').length,
      outbound: calls.filter((c) => c.direction === 'OUTBOUND').length,
      averageDurationMs: calls.length
        ? Math.round(calls.reduce((sum, c) => sum + c.durationMs, 0) / calls.length)
        : null,
      languages,
    },
    handledByCareLoop: {
      appointmentsRequested: outcomeCount('APPOINTMENT_REQUESTED'),
      appointmentsMoved: outcomeCount('APPOINTMENT_RESCHEDULED'),
      appointmentsCancelled: outcomeCount('APPOINTMENT_CANCELLED'),
      healthUpdates: outcomeCount('HEALTH_UPDATE_RECORDED') + outcomeCount('FOLLOW_UP_COMPLETED'),
      messagesDelivered: outcomeCount('MESSAGE_DELIVERED'),
    },
    escalation: {
      callsEscalated: escalatedCalls,
      rate: calls.length ? escalatedCalls / calls.length : null,
      raised: escalations.length,
      open: escalations.filter((e) => e.status !== 'RESOLVED').length,
      urgent: escalations.filter((e) => e.urgency === 'HIGH' || e.urgency === 'EMERGENCY').length,
      medianResponseMs: median,
    },
    clinicCalls: {
      delivered,
      missed,
      waiting: (status.SCHEDULED ?? 0) + (status.DUE ?? 0),
      completionRate: delivered + missed > 0 ? delivered / (delivered + missed) : null,
      understood: (status.ACKNOWLEDGED ?? 0) + (status.COMPLETED ?? 0),
      neededClarification: status.NEEDS_CLARIFICATION ?? 0,
    },
    reliability: {
      savesChecked: checks.length,
      savesVerified: checks.filter((s) => s.ok).length,
      toolCalls: toolSteps.length,
      toolFailures: toolSteps.filter((s) => !s.ok).length,
    },
  };
}

// --- The patient's own view ---------------------------------------------------------------------

export async function listPatientOutreach(patientId: string) {
  const [ringing, history] = await Promise.all([
    Outreach.find({ patientId, status: 'DUE' })
      .select('kind category scheduledFor clinicId doctorId attempts')
      .populate('clinicId', 'name')
      .populate('doctorId', 'name')
      .sort({ scheduledFor: 1 })
      .limit(5)
      .lean(),
    Outreach.find({ patientId, status: { $in: ['ACKNOWLEDGED', 'COMPLETED', 'NEEDS_CLARIFICATION', 'MISSED'] } })
      .select('kind category message questions status deliveredAt scheduledFor clinicId doctorId patientResponse comprehension')
      .populate('clinicId', 'name')
      .populate('doctorId', 'name')
      .sort({ updatedAt: -1 })
      .limit(30)
      .lean(),
  ]);
  // The words of a message are only ever read out on the call, after CareLoop has checked who is
  // listening. A waiting or missed one is never sent to the screen.
  return {
    ringing,
    history: history.map((item) => (item.status === 'MISSED' ? { ...item, message: '', questions: [] } : item)),
  };
}

export async function declineOutreach(userId: string, patientId: string, outreachId: string, meta: RequestMeta) {
  assertObjectId(outreachId, 'call');
  const call = await Outreach.findOneAndUpdate(
    { _id: outreachId, patientId, status: 'DUE' },
    { $push: { attempts: { at: new Date(), outcome: 'DECLINED', voiceSessionId: null } } },
    { new: true }
  )
    .select('_id status attempts')
    .lean();
  if (!call) throw new AppError(404, 'That call is no longer waiting', 'NOT_FOUND');
  await recordAuditLog({
    actorUserId: userId,
    actorRole: 'PATIENT',
    action: 'OUTREACH_DECLINED',
    resourceType: 'OUTREACH',
    resourceId: outreachId,
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
  });
  return call;
}

export async function getPatientCareRecord(patientId: string) {
  const [questions, updates, calls] = await Promise.all([
    Escalation.find({ patientId, reasonCategory: { $in: ['CLINICAL_QUESTION', 'MISSING_INFO', 'STAFF_REQUEST'] } })
      .select('patientQuestion summary status response respondedAt createdAt clinicId reasonCategory')
      .populate('clinicId', 'name')
      .sort({ createdAt: -1 })
      .limit(20)
      .lean(),
    HealthUpdate.find({ patientId, source: { $ne: 'CLINIC_NOTE' } })
      .select('summary symptoms answers source createdAt clinicId')
      .populate('clinicId', 'name')
      .sort({ createdAt: -1 })
      .limit(20)
      .lean(),
    Interaction.find({ patientId })
      .select('direction startedAt durationMs summary outcomes')
      .sort({ startedAt: -1 })
      .limit(15)
      .lean(),
  ]);
  return { questions, healthUpdates: updates, calls };
}

export async function listCaregivers(patientId: string) {
  return Caregiver.find({ patientId }).sort({ status: 1, authorizedAt: -1 }).lean();
}

export async function authorizeCaregiver(
  userId: string,
  patientId: string,
  input: {
    name: string;
    relationship: string;
    phone: string;
    canReceiveUpdates?: boolean;
    canManageAppointments?: boolean;
  },
  meta: RequestMeta
) {
  const active = await Caregiver.countDocuments({ patientId, status: 'AUTHORIZED' });
  if (active >= 5) throw new AppError(409, 'You can authorize at most 5 caregivers', 'LIMIT_REACHED');
  const caregiver = await Caregiver.create({
    patientId,
    name: input.name.trim(),
    relationship: input.relationship.trim(),
    phone: input.phone.trim(),
    canReceiveUpdates: input.canReceiveUpdates ?? true,
    canManageAppointments: input.canManageAppointments ?? false,
    status: 'AUTHORIZED',
    authorizedAt: new Date(),
  });
  await recordAuditLog({
    actorUserId: userId,
    actorRole: 'PATIENT',
    action: 'CAREGIVER_AUTHORIZED',
    resourceType: 'CAREGIVER',
    resourceId: caregiver._id.toString(),
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
    metadata: {
      canReceiveUpdates: caregiver.canReceiveUpdates,
      canManageAppointments: caregiver.canManageAppointments,
    },
  });
  return caregiver.toObject();
}

export async function revokeCaregiver(userId: string, patientId: string, caregiverId: string, meta: RequestMeta) {
  assertObjectId(caregiverId, 'caregiver');
  const caregiver = await Caregiver.findOneAndUpdate(
    { _id: caregiverId, patientId, status: 'AUTHORIZED' },
    { $set: { status: 'REVOKED', revokedAt: new Date() } },
    { new: true }
  ).lean();
  if (!caregiver) throw new AppError(404, 'Caregiver not found', 'NOT_FOUND');
  await recordAuditLog({
    actorUserId: userId,
    actorRole: 'PATIENT',
    action: 'CAREGIVER_REVOKED',
    resourceType: 'CAREGIVER',
    resourceId: caregiverId,
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
  });
  return caregiver;
}
