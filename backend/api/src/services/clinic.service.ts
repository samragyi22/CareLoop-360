import mongoose from 'mongoose';
import { AppError } from '../middleware/errorHandler';
import {
  ACTIVE_APPOINTMENT_STATUSES,
  Appointment,
  APPOINTMENT_STATUSES,
  type AppointmentStatus,
} from '../models/Appointment';
import { Availability } from '../models/Availability';
import { Clinic } from '../models/Clinic';
import { Consent } from '../models/Consent';
import { Doctor } from '../models/Doctor';
import { Escalation, ESCALATION_STATUSES, type EscalationStatus } from '../models/Escalation';
import { Patient } from '../models/Patient';
import { Service } from '../models/Service';
import {
  assertNoAvailabilityOverlap,
  assertSlotAvailableForDoctor,
  assertValidClinicTransition,
  buildPaginationMeta,
  isValidTimeZone,
  parsePagination,
} from '../utils/schedule';
import { releaseAppointmentLocks, reserveRescheduleSlotLocks } from '../utils/slotLock';
import { recordAuditLog, type AuditEvent } from './audit.service';

type RequestMeta = Pick<AuditEvent, 'ipAddress' | 'userAgent'>;

export async function getClinicDashboardOverview(clinicId: string) {
  const clinic = await Clinic.findById(clinicId).lean();
  if (!clinic) {
    throw new AppError(404, 'Clinic not found', 'NOT_FOUND');
  }

  const now = new Date();
  const startOfDay = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const endOfDay = new Date(startOfDay.getTime() + 24 * 60 * 60 * 1000);

  const [
    doctorCount,
    activeDoctorCount,
    serviceCount,
    activeServiceCount,
    totalAppointments,
    pendingRequests,
    todaysAppointments,
    upcomingAppointments,
    recentActivity,
  ] = await Promise.all([
    Doctor.countDocuments({ clinicId }),
    Doctor.countDocuments({ clinicId, active: true }),
    Service.countDocuments({ clinicId }),
    Service.countDocuments({ clinicId, active: true }),
    Appointment.countDocuments({ clinicId }),
    Appointment.countDocuments({ clinicId, status: { $in: ['REQUESTED', 'PENDING'] } }),
    Appointment.find({
      clinicId,
      appointmentDate: { $gte: startOfDay, $lt: endOfDay },
      status: { $in: ACTIVE_APPOINTMENT_STATUSES },
    })
      .populate({ path: 'patientId', select: 'userId', populate: { path: 'userId', select: 'name phone' } })
      .populate('doctorId', 'name specialty')
      .populate('serviceId', 'name durationMinutes')
      .sort({ appointmentDate: 1 })
      .limit(20)
      .lean(),
    Appointment.find({
      clinicId,
      appointmentDate: { $gte: now },
      status: { $in: ACTIVE_APPOINTMENT_STATUSES },
    })
      .populate({ path: 'patientId', select: 'userId', populate: { path: 'userId', select: 'name phone' } })
      .populate('doctorId', 'name specialty')
      .populate('serviceId', 'name durationMinutes')
      .sort({ appointmentDate: 1 })
      .limit(10)
      .lean(),
    Appointment.find({ clinicId })
      .populate({ path: 'patientId', select: 'userId', populate: { path: 'userId', select: 'name' } })
      .populate('doctorId', 'name')
      .populate('serviceId', 'name')
      .sort({ updatedAt: -1 })
      .limit(8)
      .lean(),
  ]);

  return {
    clinic,
    counts: {
      doctors: doctorCount,
      activeDoctors: activeDoctorCount,
      services: serviceCount,
      activeServices: activeServiceCount,
      appointments: totalAppointments,
      pendingRequests,
      todayCount: todaysAppointments.length,
      upcomingCount: upcomingAppointments.length,
    },
    todaysAppointments,
    upcomingAppointments,
    recentActivity,
  };
}

// --- Doctors ---
export async function listClinicDoctors(clinicId: string, query: Record<string, unknown>) {
  const params = parsePagination(query);
  const filter: Record<string, unknown> = { clinicId };
  if (query.active === 'true') filter.active = true;
  if (query.active === 'false') filter.active = false;

  const [items, total] = await Promise.all([
    Doctor.find(filter).sort({ name: 1 }).skip(params.skip).limit(params.limit).lean(),
    Doctor.countDocuments(filter),
  ]);

  return { items, pagination: buildPaginationMeta(total, params) };
}

export async function createClinicDoctor(
  actorUserId: string,
  clinicId: string,
  input: { name: string; specialty: string; active?: boolean },
  meta: RequestMeta
) {
  const doctor = await Doctor.create({
    clinicId,
    name: input.name.trim(),
    specialty: input.specialty.trim(),
    active: input.active ?? true,
  });

  await recordAuditLog({
    actorUserId,
    actorRole: 'CLINIC_STAFF',
    action: 'DOCTOR_CREATED',
    resourceType: 'DOCTOR',
    resourceId: doctor._id.toString(),
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
    metadata: { clinicId },
  });

  return doctor.toObject();
}

export async function updateClinicDoctor(
  actorUserId: string,
  clinicId: string,
  doctorId: string,
  input: { name?: string; specialty?: string; active?: boolean },
  meta: RequestMeta
) {
  if (!mongoose.Types.ObjectId.isValid(doctorId)) {
    throw new AppError(400, 'Invalid doctor identifier', 'INVALID_ID');
  }
  const doctor = await Doctor.findOne({ _id: doctorId, clinicId });
  if (!doctor) {
    throw new AppError(404, 'Doctor not found in your clinic', 'NOT_FOUND');
  }

  if (input.name !== undefined) doctor.name = input.name.trim();
  if (input.specialty !== undefined) doctor.specialty = input.specialty.trim();
  if (input.active !== undefined) doctor.active = input.active;
  await doctor.save();

  await recordAuditLog({
    actorUserId,
    actorRole: 'CLINIC_STAFF',
    action: 'DOCTOR_UPDATED',
    resourceType: 'DOCTOR',
    resourceId: doctor._id.toString(),
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
    metadata: { clinicId, active: doctor.active },
  });

  return doctor.toObject();
}

// --- Services ---
export async function listClinicServices(clinicId: string, query: Record<string, unknown>) {
  const params = parsePagination(query);
  const filter: Record<string, unknown> = { clinicId };
  if (query.active === 'true') filter.active = true;
  if (query.active === 'false') filter.active = false;

  const [items, total] = await Promise.all([
    Service.find(filter).sort({ name: 1 }).skip(params.skip).limit(params.limit).lean(),
    Service.countDocuments(filter),
  ]);

  return { items, pagination: buildPaginationMeta(total, params) };
}

export async function createClinicService(
  actorUserId: string,
  clinicId: string,
  input: {
    name: string;
    description?: string;
    specialty: string;
    durationMinutes: number;
    preparationInstructions?: string;
    active?: boolean;
  },
  meta: RequestMeta
) {
  const service = await Service.create({
    clinicId,
    name: input.name.trim(),
    description: input.description?.trim() ?? '',
    specialty: input.specialty.trim(),
    durationMinutes: input.durationMinutes,
    preparationInstructions: input.preparationInstructions?.trim() ?? '',
    active: input.active ?? true,
  });

  await recordAuditLog({
    actorUserId,
    actorRole: 'CLINIC_STAFF',
    action: 'SERVICE_CREATED',
    resourceType: 'SERVICE',
    resourceId: service._id.toString(),
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
    metadata: { clinicId },
  });

  return service.toObject();
}

export async function updateClinicService(
  actorUserId: string,
  clinicId: string,
  serviceId: string,
  input: {
    name?: string;
    description?: string;
    specialty?: string;
    durationMinutes?: number;
    preparationInstructions?: string;
    active?: boolean;
  },
  meta: RequestMeta
) {
  if (!mongoose.Types.ObjectId.isValid(serviceId)) {
    throw new AppError(400, 'Invalid service identifier', 'INVALID_ID');
  }
  const service = await Service.findOne({ _id: serviceId, clinicId });
  if (!service) {
    throw new AppError(404, 'Service not found in your clinic', 'NOT_FOUND');
  }

  if (input.name !== undefined) service.name = input.name.trim();
  if (input.description !== undefined) service.description = input.description.trim();
  if (input.specialty !== undefined) service.specialty = input.specialty.trim();
  if (input.durationMinutes !== undefined) service.durationMinutes = input.durationMinutes;
  if (input.preparationInstructions !== undefined) {
    service.preparationInstructions = input.preparationInstructions.trim();
  }
  if (input.active !== undefined) service.active = input.active;
  await service.save();

  await recordAuditLog({
    actorUserId,
    actorRole: 'CLINIC_STAFF',
    action: 'SERVICE_UPDATED',
    resourceType: 'SERVICE',
    resourceId: service._id.toString(),
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
    metadata: { clinicId, active: service.active },
  });

  return service.toObject();
}

// --- Availability ---
export async function listClinicAvailability(clinicId: string, doctorId?: string) {
  const filter: Record<string, unknown> = { clinicId };
  if (doctorId) {
    if (!mongoose.Types.ObjectId.isValid(doctorId)) {
      throw new AppError(400, 'Invalid doctor identifier', 'INVALID_ID');
    }
    filter.doctorId = doctorId;
  }

  return Availability.find(filter)
    .populate('doctorId', 'name specialty active')
    .sort({ dayOfWeek: 1, startTime: 1 })
    .lean();
}

export async function createClinicAvailability(
  actorUserId: string,
  clinicId: string,
  input: {
    doctorId: string;
    dayOfWeek: number;
    startTime: string;
    endTime: string;
    slotDurationMinutes: number;
    timezone: string;
    active?: boolean;
  },
  meta: RequestMeta
) {
  if (!isValidTimeZone(input.timezone)) {
    throw new AppError(400, 'Invalid IANA timezone identifier', 'INVALID_TIMEZONE');
  }
  const doctor = await Doctor.findOne({ _id: input.doctorId, clinicId }).select('_id').lean();
  if (!doctor) {
    throw new AppError(404, 'Doctor not found in your clinic', 'NOT_FOUND');
  }

  const active = input.active ?? true;
  if (active) {
    await assertNoAvailabilityOverlap({
      doctorId: doctor._id,
      dayOfWeek: input.dayOfWeek,
      startTime: input.startTime,
      endTime: input.endTime,
    });
  }

  const availability = await Availability.create({
    clinicId,
    doctorId: doctor._id,
    dayOfWeek: input.dayOfWeek,
    startTime: input.startTime,
    endTime: input.endTime,
    slotDurationMinutes: input.slotDurationMinutes,
    timezone: input.timezone.trim(),
    active,
  });

  await recordAuditLog({
    actorUserId,
    actorRole: 'CLINIC_STAFF',
    action: 'AVAILABILITY_CREATED',
    resourceType: 'AVAILABILITY',
    resourceId: availability._id.toString(),
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
    metadata: { clinicId, doctorId: doctor._id.toString(), dayOfWeek: input.dayOfWeek },
  });

  return Availability.findById(availability._id)
    .populate('doctorId', 'name specialty active')
    .lean();
}

export async function updateClinicAvailability(
  actorUserId: string,
  clinicId: string,
  availabilityId: string,
  input: {
    dayOfWeek?: number;
    startTime?: string;
    endTime?: string;
    slotDurationMinutes?: number;
    timezone?: string;
    active?: boolean;
  },
  meta: RequestMeta
) {
  if (!mongoose.Types.ObjectId.isValid(availabilityId)) {
    throw new AppError(400, 'Invalid availability identifier', 'INVALID_ID');
  }

  const doc = await Availability.findOne({ _id: availabilityId, clinicId });
  if (!doc) {
    throw new AppError(404, 'Availability schedule not found in your clinic', 'NOT_FOUND');
  }

  if (input.timezone && !isValidTimeZone(input.timezone)) {
    throw new AppError(400, 'Invalid IANA timezone identifier', 'INVALID_TIMEZONE');
  }

  const nextDay = input.dayOfWeek ?? doc.dayOfWeek;
  const nextStart = input.startTime ?? doc.startTime;
  const nextEnd = input.endTime ?? doc.endTime;
  const nextActive = input.active ?? doc.active;

  if (nextActive) {
    await assertNoAvailabilityOverlap({
      doctorId: doc.doctorId,
      dayOfWeek: nextDay,
      startTime: nextStart,
      endTime: nextEnd,
      excludeId: doc._id.toString(),
    });
  }

  doc.dayOfWeek = nextDay;
  doc.startTime = nextStart;
  doc.endTime = nextEnd;
  if (input.slotDurationMinutes !== undefined) doc.slotDurationMinutes = input.slotDurationMinutes;
  if (input.timezone !== undefined) doc.timezone = input.timezone.trim();
  doc.active = nextActive;
  await doc.save();

  await recordAuditLog({
    actorUserId,
    actorRole: 'CLINIC_STAFF',
    action: 'AVAILABILITY_UPDATED',
    resourceType: 'AVAILABILITY',
    resourceId: doc._id.toString(),
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
    metadata: { clinicId },
  });

  return Availability.findById(doc._id).populate('doctorId', 'name specialty active').lean();
}

export async function deleteClinicAvailability(
  actorUserId: string,
  clinicId: string,
  availabilityId: string,
  meta: RequestMeta
) {
  if (!mongoose.Types.ObjectId.isValid(availabilityId)) {
    throw new AppError(400, 'Invalid availability identifier', 'INVALID_ID');
  }
  const deleted = await Availability.findOneAndDelete({ _id: availabilityId, clinicId });
  if (!deleted) {
    throw new AppError(404, 'Availability schedule not found in your clinic', 'NOT_FOUND');
  }

  await recordAuditLog({
    actorUserId,
    actorRole: 'CLINIC_STAFF',
    action: 'AVAILABILITY_DELETED',
    resourceType: 'AVAILABILITY',
    resourceId: availabilityId,
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
    metadata: { clinicId },
  });
}

// --- Appointments ---
export async function listClinicAppointments(clinicId: string, query: Record<string, unknown>) {
  const params = parsePagination(query);
  const filter: Record<string, unknown> = { clinicId };

  if (
    typeof query.status === 'string' &&
    APPOINTMENT_STATUSES.includes(query.status as AppointmentStatus)
  ) {
    filter.status = query.status;
  }

  if (typeof query.doctorId === 'string' && query.doctorId.trim()) {
    if (!mongoose.Types.ObjectId.isValid(query.doctorId)) {
      throw new AppError(400, 'Invalid doctor identifier', 'INVALID_ID');
    }
    filter.doctorId = query.doctorId;
  }

  if (typeof query.from === 'string' || typeof query.to === 'string') {
    const dateFilter: Record<string, Date> = {};
    if (typeof query.from === 'string' && query.from) {
      const fromDate = new Date(query.from);
      if (!Number.isNaN(fromDate.getTime())) dateFilter.$gte = fromDate;
    }
    if (typeof query.to === 'string' && query.to) {
      const toDate = new Date(query.to);
      if (!Number.isNaN(toDate.getTime())) dateFilter.$lte = toDate;
    }
    if (Object.keys(dateFilter).length > 0) filter.appointmentDate = dateFilter;
  }

  const [items, total] = await Promise.all([
    Appointment.find(filter)
      .populate({
        path: 'patientId',
        select: 'preferredLanguage timezone communicationPreferences userId',
        populate: { path: 'userId', select: 'name email phone' },
      })
      .populate('doctorId', 'name specialty')
      .populate('serviceId', 'name durationMinutes specialty')
      .sort({ appointmentDate: -1 })
      .skip(params.skip)
      .limit(params.limit)
      .lean(),
    Appointment.countDocuments(filter),
  ]);

  return { items, pagination: buildPaginationMeta(total, params) };
}

export async function getClinicAppointmentById(clinicId: string, appointmentId: string) {
  if (!mongoose.Types.ObjectId.isValid(appointmentId)) {
    throw new AppError(400, 'Invalid appointment identifier', 'INVALID_ID');
  }
  const appointment = await Appointment.findOne({ _id: appointmentId, clinicId })
    .populate({
      path: 'patientId',
      select: 'preferredLanguage timezone communicationPreferences userId',
      populate: { path: 'userId', select: 'name email phone' },
    })
    .populate('doctorId', 'name specialty')
    .populate('serviceId', 'name durationMinutes specialty preparationInstructions')
    .lean();

  if (!appointment) {
    throw new AppError(404, 'Appointment not found in your clinic', 'NOT_FOUND');
  }

  const patientRef = appointment.patientId as unknown as { _id: mongoose.Types.ObjectId };
  const consents = await Consent.find({ patientId: patientRef._id })
    .select('consentPurpose communicationChannel status grantedAt revokedAt')
    .lean();

  return { appointment, consents };
}

export async function updateClinicAppointmentStatus(
  actorUserId: string,
  clinicId: string,
  appointmentId: string,
  input: {
    status: 'PENDING' | 'CONFIRMED' | 'REJECTED' | 'CANCELLED' | 'COMPLETED' | 'NO_SHOW';
    statusReason?: string;
    preparationInstructions?: string;
  },
  meta: RequestMeta
) {
  if (!mongoose.Types.ObjectId.isValid(appointmentId)) {
    throw new AppError(400, 'Invalid appointment identifier', 'INVALID_ID');
  }

  const appointment = await Appointment.findOne({ _id: appointmentId, clinicId });
  if (!appointment) {
    throw new AppError(404, 'Appointment not found in your clinic', 'NOT_FOUND');
  }

  assertValidClinicTransition(appointment.status, input.status);

  appointment.status = input.status;
  // Never falsely mark an appointment as PROVIDER_CONFIRMED without an external booking ID.
  if (input.status === 'CONFIRMED') {
    appointment.confirmationStatus = 'CLINIC_CONFIRMED';
  } else if (input.status === 'PENDING') {
    appointment.confirmationStatus = 'UNCONFIRMED';
  } else if (input.status === 'CANCELLED' || input.status === 'REJECTED') {
    appointment.confirmationStatus = 'UNCONFIRMED';
  }

  if (input.statusReason !== undefined) {
    appointment.statusReason = input.statusReason.trim();
  }
  if (input.preparationInstructions !== undefined) {
    appointment.preparationInstructions = input.preparationInstructions.trim();
  }

  await appointment.save();

  if (
    input.status === 'CANCELLED' ||
    input.status === 'REJECTED' ||
    input.status === 'COMPLETED' ||
    input.status === 'NO_SHOW'
  ) {
    await releaseAppointmentLocks(appointment._id);
  }

  await recordAuditLog({
    actorUserId,
    actorRole: 'CLINIC_STAFF',
    action: `APPOINTMENT_${input.status}`,
    resourceType: 'APPOINTMENT',
    resourceId: appointment._id.toString(),
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
    metadata: { clinicId, confirmationStatus: appointment.confirmationStatus },
  });

  return getClinicAppointmentById(clinicId, appointment._id.toString());
}

export async function rescheduleClinicAppointment(
  actorUserId: string,
  clinicId: string,
  appointmentId: string,
  input: { appointmentDate: string; timezone?: string; reason?: string },
  meta: RequestMeta
) {
  if (!mongoose.Types.ObjectId.isValid(appointmentId)) {
    throw new AppError(400, 'Invalid appointment identifier', 'INVALID_ID');
  }

  const appointment = await Appointment.findOne({ _id: appointmentId, clinicId });
  if (!appointment) {
    throw new AppError(404, 'Appointment not found in your clinic', 'NOT_FOUND');
  }

  if (!ACTIVE_APPOINTMENT_STATUSES.includes(appointment.status)) {
    throw new AppError(
      400,
      `Cannot reschedule an appointment in ${appointment.status} status`,
      'INVALID_STATE_TRANSITION'
    );
  }

  if (input.timezone && !isValidTimeZone(input.timezone)) {
    throw new AppError(400, 'Invalid IANA timezone identifier', 'INVALID_TIMEZONE');
  }

  const newStart = new Date(input.appointmentDate);
  if (Number.isNaN(newStart.getTime())) {
    throw new AppError(400, 'Invalid appointment date', 'INVALID_DATE');
  }
  const newEnd = new Date(newStart.getTime() + appointment.durationMinutes * 60_000);

  await assertSlotAvailableForDoctor({
    doctorId: appointment.doctorId,
    clinicId: appointment.clinicId,
    startDate: newStart,
    endDate: newEnd,
    excludeAppointmentId: appointment._id.toString(),
  });

  const lockTx = await reserveRescheduleSlotLocks(
    appointment.doctorId,
    appointment._id,
    appointment.appointmentDate,
    appointment.endDate,
    newStart,
    newEnd
  );
  try {
    appointment.appointmentDate = newStart;
    appointment.endDate = newEnd;
    if (input.timezone) appointment.timezone = input.timezone.trim();
    appointment.status = 'RESCHEDULED';
    appointment.confirmationStatus = 'CLINIC_CONFIRMED';
    appointment.statusReason = input.reason?.trim() ?? 'Rescheduled by clinic';
    await appointment.save();
    await lockTx.commit();
  } catch (err) {
    await lockTx.rollback();
    throw err;
  }

  await recordAuditLog({
    actorUserId,
    actorRole: 'CLINIC_STAFF',
    action: 'APPOINTMENT_RESCHEDULED_BY_CLINIC',
    resourceType: 'APPOINTMENT',
    resourceId: appointment._id.toString(),
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
    metadata: { clinicId },
  });

  return getClinicAppointmentById(clinicId, appointment._id.toString());
}

// --- Clinic-associated Patients (strictly scoped via clinic appointments) ---
export async function listClinicPatients(clinicId: string, query: Record<string, unknown>) {
  const params = parsePagination(query);

  const grouped = await Appointment.aggregate<{
    _id: mongoose.Types.ObjectId;
    appointmentCount: number;
    latestAppointmentDate: Date;
  }>([
    { $match: { clinicId: new mongoose.Types.ObjectId(clinicId) } },
    {
      $group: {
        _id: '$patientId',
        appointmentCount: { $sum: 1 },
        latestAppointmentDate: { $max: '$appointmentDate' },
      },
    },
    { $sort: { latestAppointmentDate: -1 } },
    {
      $facet: {
        items: [{ $skip: params.skip }, { $limit: params.limit }],
        total: [{ $count: 'count' }],
      },
    },
  ]);

  const pageRows = (grouped[0] as unknown as {
    items: Array<{
      _id: mongoose.Types.ObjectId;
      appointmentCount: number;
      latestAppointmentDate: Date;
    }>;
    total: Array<{ count: number }>;
  }) ?? { items: [], total: [] };

  const total = pageRows.total[0]?.count ?? 0;
  const patientIds = pageRows.items.map((r) => r._id);

  const [patients, consents] = await Promise.all([
    Patient.find({ _id: { $in: patientIds } })
      .select('preferredLanguage timezone communicationPreferences userId')
      .populate('userId', 'name email phone')
      .lean(),
    Consent.find({ patientId: { $in: patientIds } })
      .select('patientId consentPurpose communicationChannel status grantedAt revokedAt')
      .lean(),
  ]);

  const patientMap = new Map(patients.map((p) => [p._id.toString(), p]));
  const consentMap = new Map<string, typeof consents>();
  for (const c of consents) {
    const key = c.patientId.toString();
    const arr = consentMap.get(key) ?? [];
    arr.push(c);
    consentMap.set(key, arr);
  }

  const items = pageRows.items
    .map((row) => {
      const patient = patientMap.get(row._id.toString());
      if (!patient) return null;
      return {
        patient,
        consents: consentMap.get(row._id.toString()) ?? [],
        appointmentCount: row.appointmentCount,
        latestAppointmentDate: row.latestAppointmentDate,
      };
    })
    .filter(Boolean);

  return { items, pagination: buildPaginationMeta(total, params) };
}

// --- Human Escalations (strictly scoped to this clinic) ---
export async function listClinicEscalations(clinicId: string, query: Record<string, unknown>) {
  const params = parsePagination(query);
  const filter: Record<string, unknown> = { clinicId };
  if (
    typeof query.status === 'string' &&
    ESCALATION_STATUSES.includes(query.status as EscalationStatus)
  ) {
    filter.status = query.status;
  }
  const [items, total] = await Promise.all([
    Escalation.find(filter)
      .populate({ path: 'patientId', select: 'userId', populate: { path: 'userId', select: 'name phone email' } })
      .sort({ createdAt: -1 })
      .skip(params.skip)
      .limit(params.limit)
      .lean(),
    Escalation.countDocuments(filter),
  ]);
  return { items, pagination: buildPaginationMeta(total, params) };
}

export async function updateClinicEscalationStatus(
  actorUserId: string,
  clinicId: string,
  escalationId: string,
  status: EscalationStatus,
  meta: RequestMeta
) {
  if (!mongoose.Types.ObjectId.isValid(escalationId)) {
    throw new AppError(400, 'Invalid escalation identifier', 'INVALID_ID');
  }
  const esc = await Escalation.findOne({ _id: escalationId, clinicId });
  if (!esc) {
    throw new AppError(404, 'Escalation not found in your clinic', 'NOT_FOUND');
  }
  esc.status = status;
  if (status === 'ACKNOWLEDGED' || status === 'RESOLVED') {
    esc.acknowledgedByUserId = new mongoose.Types.ObjectId(actorUserId);
  }
  if (status === 'RESOLVED') {
    esc.resolvedAt = new Date();
  }
  await esc.save();

  await recordAuditLog({
    actorUserId,
    actorRole: 'CLINIC_STAFF',
    action: 'ESCALATION_STATUS_UPDATED',
    resourceType: 'ESCALATION',
    resourceId: esc._id.toString(),
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
    metadata: { clinicId, status },
  });

  return esc.toObject();
}
