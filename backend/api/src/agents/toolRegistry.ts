// The tools CareLoop's agents can use. Each one does a whole patient-level job ("find a time with
// this doctor", "move my appointment") rather than a single database query, so a spoken turn needs
// one model request instead of a chain of them. Every tool returns a `view` that is read back from
// a fixed template, so nothing is said that the database did not return.
import mongoose from 'mongoose';
import { z, type ZodType } from 'zod';
import { AppError } from '../middleware/errorHandler';
import { ACTIVE_APPOINTMENT_STATUSES, Appointment } from '../models/Appointment';
import { Availability } from '../models/Availability';
import { Clinic } from '../models/Clinic';
import { Doctor } from '../models/Doctor';
import {
  Escalation,
  type EscalationCategory,
  type EscalationUrgency,
} from '../models/Escalation';
import { HealthUpdate, SYMPTOM_SEVERITIES, type SymptomSeverity } from '../models/HealthUpdate';
import { Service } from '../models/Service';
import { recordAuditLog } from '../services/audit.service';
import {
  cancelPatientAppointment,
  listPatientAppointments,
  requestPatientAppointment,
  reschedulePatientAppointment,
} from '../services/patient.service';
import {
  assertPatientCanModify,
  assertSlotAvailableForDoctor,
  getAvailableSlotsForDate,
  isValidTimeZone,
  timeToMinutes,
} from '../utils/schedule';
import { formatDateTime } from '../voice/speakable';
import {
  clearPendingConfirmation,
  getActivePendingConfirmation,
  localDate,
  setPendingConfirmation,
  weekdayOf,
} from './conversationState';
import type { GroqToolDefinition } from './groqToolRunner';
import type {
  AgentContext,
  AgentType,
  CompactAppointment,
  CompactClinic,
  CompactDoctor,
  CompactService,
  CompactSlot,
  PendingConfirmation,
  ReplyView,
  SlotPurpose,
  ToolResult,
} from './types';

const TOOL_TIMEOUT_MS = 8_000;
const SEARCH_AHEAD_DAYS = 14;
const MAX_BOOK_AHEAD_DAYS = 120;
const OFFER_COUNT = 3;

interface RegisteredTool {
  name: string;
  description: string;
  parametersJson: Record<string, unknown>;
  schema: ZodType;
  readOnly: boolean;
  execute: (args: any, ctx: AgentContext) => Promise<ToolResult>;
}

// ---------------------------------------------------------------------------------------------
// Compact shapes
// ---------------------------------------------------------------------------------------------

function toCompactClinic(doc: any): CompactClinic {
  return {
    id: doc._id.toString(),
    name: doc.name,
    city: doc.address?.city ?? '',
    state: doc.address?.state ?? '',
    country: doc.address?.country ?? '',
    phone: doc.contactDetails?.phone ?? '',
    email: doc.contactDetails?.email ?? '',
    verificationStatus: doc.verificationStatus,
  };
}

function toCompactService(doc: any): CompactService {
  return {
    id: doc._id.toString(),
    clinicId: doc.clinicId.toString(),
    name: doc.name,
    specialty: doc.specialty,
    durationMinutes: doc.durationMinutes,
    description: doc.description ?? '',
    preparationInstructions: doc.preparationInstructions ?? '',
  };
}

function toCompactAppointment(doc: any): CompactAppointment {
  return {
    id: doc._id.toString(),
    clinicId: (doc.clinicId?._id ?? doc.clinicId).toString(),
    clinicName: doc.clinicId?.name ?? 'the clinic',
    doctorId: (doc.doctorId?._id ?? doc.doctorId).toString(),
    doctorName: doc.doctorId?.name ?? 'the doctor',
    serviceId: (doc.serviceId?._id ?? doc.serviceId).toString(),
    serviceName: doc.serviceId?.name ?? 'your visit',
    appointmentDate:
      doc.appointmentDate instanceof Date
        ? doc.appointmentDate.toISOString()
        : String(doc.appointmentDate),
    durationMinutes: doc.durationMinutes,
    timezone: doc.timezone,
    status: doc.status,
    confirmationStatus: doc.confirmationStatus,
    preparationInstructions: doc.preparationInstructions ?? '',
  };
}

// ---------------------------------------------------------------------------------------------
// Matching names heard over a phone line
// ---------------------------------------------------------------------------------------------

// Speech recognition spells names by ear ("Sarma", "Mehata"), so compare how they sound.
function soundKey(word: string): string {
  return word
    .toLowerCase()
    .replace(/[^a-z]/g, '')
    .replace(/ph/g, 'f')
    .replace(/sh/g, 's')
    .replace(/[wv]/g, 'v')
    .replace(/ee|ea/g, 'i')
    .replace(/oo|ou/g, 'u')
    .replace(/(?<=[bcdgjkpt])h/g, '')
    .replace(/([a-z])\1+/g, '$1')
    .replace(/y$/, 'i')
    .replace(/a(?=[a-z])/g, (m, offset: number) => (offset === 0 ? m : ''));
}

function editDistance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let previous = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const current = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, previous + (a[i - 1] === b[j - 1] ? 0 : 1));
      previous = current;
    }
  }
  return row[b.length];
}

const NAME_NOISE = new Set(['dr', 'doctor', 'doc', 'mr', 'mrs', 'ms', 'the', 'with', 'clinic', 'ji']);

function nameTokens(name: string): string[] {
  return name
    .toLowerCase()
    .replace(/[^a-z\s]/g, ' ')
    .split(/\s+/)
    .filter((token) => token.length > 1 && !NAME_NOISE.has(token));
}

function tokenSimilarity(query: string, candidate: string): number {
  if (query === candidate) return 1;
  if (query.length >= 3 && (candidate.startsWith(query) || query.startsWith(candidate))) return 0.85;
  const [qk, ck] = [soundKey(query), soundKey(candidate)];
  if (qk.length >= 2 && qk === ck) return 0.8;
  const distance = editDistance(query, candidate);
  const longest = Math.max(query.length, candidate.length);
  if (longest >= 4 && distance <= 1) return 0.7;
  if (longest >= 7 && distance <= 2) return 0.6;
  if (qk.length >= 3 && editDistance(qk, ck) <= 1) return 0.6;
  return 0;
}

// 0..1: how well the spoken words match a stored name.
function nameScore(spoken: string, stored: string): number {
  const query = nameTokens(spoken);
  const target = nameTokens(stored);
  if (query.length === 0 || target.length === 0) return 0;
  const total = query.reduce(
    (sum, q) => sum + Math.max(...target.map((t) => tokenSimilarity(q, t))),
    0
  );
  return total / query.length;
}

// Everyday words for a specialty, in English and Hindi.
const SPECIALTY_HINTS: Array<[RegExp, RegExp]> = [
  [/skin|derma|twacha|rash|acne|hair|त्वचा/i, /dermat/i],
  [/heart|cardio|\bdil\b|हृदय|दिल/i, /cardio/i],
  [/child|kid|baby|bachch|bachho|paediat|pediat|बच्च/i, /p(a)?ediatric/i],
  [/bone|joint|ortho|haddi|knee|हड्डी/i, /ortho/i],
  [/eye|aankh|vision|ophthal|आँख|आंख/i, /ophthal|eye/i],
  [/teeth|tooth|dental|dentist|daant|दाँत|दांत/i, /dent/i],
  [/women|gyn|pregnan|mahila|स्त्री|महिला/i, /gyn|obstet/i],
  [/\bear\b|nose|throat|\bent\b|kaan|gala|कान|गला/i, /\bent\b|otolaryng/i],
  [/general|physician|family|\bgp\b|सामान्य/i, /general|family|internal/i],
  [/diabet|sugar|thyroid|endocrin|मधुमेह/i, /endocrin|diabet/i],
  [/mental|psych|anxiety|depress|stress/i, /psych/i],
  [/physio/i, /physio/i],
];

function specialtyMatcher(input: string): (specialty: string) => boolean {
  const wanted = input.trim().toLowerCase();
  const hinted = SPECIALTY_HINTS.filter(([lay]) => lay.test(wanted)).map(([, formal]) => formal);
  return (specialty: string) => {
    const s = specialty.toLowerCase();
    if (s.includes(wanted) || wanted.includes(s)) return true;
    if (hinted.some((formal) => formal.test(s))) return true;
    // "dermatologist" vs "Dermatology"
    return wanted.length >= 5 && s.slice(0, 5) === wanted.slice(0, 5);
  };
}

// ---------------------------------------------------------------------------------------------
// Directory lookups
// ---------------------------------------------------------------------------------------------

interface Directory {
  clinics: Map<string, any>;
  doctors: CompactDoctor[];
}

async function loadDirectory(): Promise<Directory> {
  const clinicDocs = await Clinic.find({ verificationStatus: 'VERIFIED' })
    .select('name address contactDetails verificationStatus')
    .sort({ name: 1 })
    .limit(100)
    .lean();
  const clinics = new Map(clinicDocs.map((c) => [c._id.toString(), c]));
  const doctorDocs = await Doctor.find({
    clinicId: { $in: clinicDocs.map((c) => c._id) },
    active: true,
  })
    .sort({ name: 1 })
    .limit(300)
    .lean();
  const doctors = doctorDocs.map((d) => ({
    id: d._id.toString(),
    clinicId: d.clinicId.toString(),
    clinicName: clinics.get(d.clinicId.toString())?.name ?? 'the clinic',
    name: d.name,
    specialty: d.specialty,
  }));
  return { clinics, doctors };
}

function bestMatches<T>(items: T[], score: (item: T) => number, floor: number): T[] {
  const scored = items
    .map((item) => ({ item, score: score(item) }))
    .filter((s) => s.score >= floor)
    .sort((a, b) => b.score - a.score);
  if (scored.length === 0) return [];
  // Keep only clear leaders, so one good match is not diluted by weak ones.
  return scored.filter((s) => scored[0].score - s.score < 0.15).map((s) => s.item);
}

type Resolved<T> = { found: T } | { view: ReplyView; note: string };

async function resolveDoctor(
  args: { doctorName?: string; specialty?: string; clinicName?: string },
  ctx: AgentContext
): Promise<Resolved<CompactDoctor>> {
  const directory = await loadDirectory();
  let pool = directory.doctors;
  if (pool.length === 0) return { view: { kind: 'NO_DOCTORS' }, note: 'No doctors are listed yet' };

  if (args.clinicName) {
    const inClinic = bestMatches(pool, (d) => nameScore(args.clinicName!, d.clinicName), 0.6);
    if (inClinic.length > 0) pool = inClinic;
  }
  const bySpecialty = args.specialty ? pool.filter((d) => specialtyMatcher(args.specialty!)(d.specialty)) : [];
  if (args.specialty) ctx.state.specialty = args.specialty;

  const choose = (doctors: CompactDoctor[], notFound?: string): Resolved<CompactDoctor> => {
    ctx.state.lastDoctors = doctors.slice(0, 5);
    ctx.state.workflowStep = 'DISCOVERING';
    return {
      view: { kind: 'CHOOSE_DOCTOR', doctors: doctors.slice(0, 4), notFound },
      note: notFound ? `No doctor matched "${notFound}"` : `${doctors.length} doctors match`,
    };
  };
  const settle = (doctor: CompactDoctor): Resolved<CompactDoctor> => {
    ctx.state.selectedDoctor = doctor;
    const clinic = directory.clinics.get(doctor.clinicId);
    if (clinic) ctx.state.selectedClinic = toCompactClinic(clinic);
    return { found: doctor };
  };

  if (args.doctorName && nameTokens(args.doctorName).length > 0) {
    const named = bestMatches(
      bySpecialty.length > 0 ? bySpecialty : pool,
      (d) => nameScore(args.doctorName!, d.name),
      0.6
    );
    if (named.length === 1) return settle(named[0]);
    if (named.length > 1) return choose(named);
    return choose(bySpecialty.length > 0 ? bySpecialty : pool, args.doctorName);
  }

  if (args.specialty) {
    if (bySpecialty.length === 0) {
      return {
        view: { kind: 'NO_DOCTORS', specialty: args.specialty },
        note: `No ${args.specialty} doctor found`,
      };
    }
    return bySpecialty.length === 1 ? settle(bySpecialty[0]) : choose(bySpecialty);
  }

  const inFocus = ctx.state.selectedDoctor;
  const stillListed = inFocus && pool.find((d) => d.id === inFocus.id);
  if (stillListed) return settle(stillListed);
  return pool.length === 1 ? settle(pool[0]) : choose(pool);
}

async function resolveService(
  doctor: CompactDoctor,
  serviceName: string | undefined,
  ctx: AgentContext
): Promise<Resolved<CompactService>> {
  const docs = await Service.find({ clinicId: doctor.clinicId, active: true }).sort({ name: 1 }).lean();
  const services = docs.map(toCompactService);
  ctx.state.lastServices = services;
  if (services.length === 0) {
    return {
      view: { kind: 'SERVICES', clinicName: doctor.clinicName, services: [] },
      note: `${doctor.clinicName} has no services listed`,
    };
  }
  const settle = (service: CompactService): Resolved<CompactService> => {
    ctx.state.selectedService = service;
    return { found: service };
  };

  if (serviceName) {
    const wanted = serviceName.toLowerCase();
    const contains = services.filter((s) => s.name.toLowerCase().includes(wanted));
    const named =
      contains.length > 0 ? contains : bestMatches(services, (s) => nameScore(serviceName, s.name), 0.5);
    if (named.length === 1) return settle(named[0]);
  }

  const sameSpecialty = services.filter(
    (s) => s.specialty.toLowerCase() === doctor.specialty.toLowerCase()
  );
  const candidates = sameSpecialty.length > 0 ? sameSpecialty : services;
  // The service already being discussed carries over, but only if this doctor offers it: a skin
  // specialist is not booked for the general consultation mentioned a minute earlier.
  const inFocus = ctx.state.selectedService;
  if (!serviceName && inFocus && candidates.some((s) => s.id === inFocus.id)) return settle(inFocus);
  if (candidates.length === 1) return settle(candidates[0]);
  // "An appointment with Dr. Rao" nearly always means an ordinary consultation.
  const consultation = candidates.find((s) => /consult|opd|check.?up|visit/i.test(s.name));
  if (consultation && !serviceName) return settle(consultation);

  return {
    view: { kind: 'CHOOSE_SERVICE', doctorName: doctor.name, services: candidates.map((s) => s.name) },
    note: `${candidates.length} services to choose from`,
  };
}

async function doctorTimezone(doctorId: string, fallback: string): Promise<string> {
  const window = await Availability.findOne({ doctorId, active: true }).select('timezone').lean();
  if (window?.timezone && isValidTimeZone(window.timezone)) return window.timezone;
  return isValidTimeZone(fallback) ? fallback : 'UTC';
}

// ---------------------------------------------------------------------------------------------
// Dates and times as the model passes them
// ---------------------------------------------------------------------------------------------

const WEEKDAY_NAMES: Array<[RegExp, number]> = [
  [/^sun|^ravi|^itva|^itwa|रवि|इतवार/i, 0],
  [/^mon|^som|सोम/i, 1],
  [/^tue|^mangal|मंगल/i, 2],
  [/^wed|^budh|बुध/i, 3],
  [/^thu|^guru|^brihas|गुरु|बृहस्पति/i, 4],
  [/^fri|^shukr|शुक्र/i, 5],
  [/^sat|^shani|शनि/i, 6],
];
const MONTH_NAMES = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

// Accepts YYYY-MM-DD, "today", "tomorrow", a weekday name, or "26 December". Returns null when it
// is not a real upcoming date, so the patient is asked instead of a wrong day being booked.
export function resolveDate(input: string, timeZone: string): string | null {
  const text = input.trim().toLowerCase().replace(/_/g, ' ');
  const today = localDate(timeZone);
  const within = (date: string) =>
    date >= today && date <= localDate(timeZone, MAX_BOOK_AHEAD_DAYS) ? date : null;

  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    if (Number.isNaN(new Date(`${text}T00:00:00Z`).getTime())) return null;
    if (text >= today) return within(text);
    // A model that has the year wrong still means the next time that day comes round.
    const [, month, day] = text.split('-');
    const thisYear = `${today.slice(0, 4)}-${month}-${day}`;
    return within(thisYear >= today ? thisYear : `${Number(today.slice(0, 4)) + 1}-${month}-${day}`);
  }
  if (/^(today|aaj|आज)$/.test(text)) return today;
  if (/^(tomorrow|kal|कल)$/.test(text)) return localDate(timeZone, 1);
  if (/day after|parso|परसों/.test(text)) return localDate(timeZone, 2);

  const weekday = WEEKDAY_NAMES.find(([pattern]) => pattern.test(text.replace(/^(next|this|agle|is)\s+/, '')));
  if (weekday) {
    const ahead = (weekday[1] - weekdayOf(today) + 7) % 7;
    const offset = /^next|^agle/.test(text) && ahead === 0 ? 7 : ahead;
    return localDate(timeZone, offset);
  }

  const dayMonth = /(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]{3})/.exec(text) ?? null;
  const monthDay = /([a-z]{3})[a-z]*\s+(\d{1,2})/.exec(text) ?? null;
  const day = dayMonth ? Number(dayMonth[1]) : monthDay ? Number(monthDay[2]) : null;
  const monthText = dayMonth ? dayMonth[2] : monthDay ? monthDay[1] : null;
  const month = monthText ? MONTH_NAMES.indexOf(monthText) : -1;
  if (day && month >= 0 && day <= 31) {
    const make = (year: number) =>
      `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const year = Number(today.slice(0, 4));
    return within(make(year) >= today ? make(year) : make(year + 1));
  }
  return null;
}

function normalizeClock(time: string): string | null {
  const match = /^(\d{1,2})[:.](\d{2})$/.exec(time.trim());
  if (!match) return null;
  const [hour, minute] = [Number(match[1]), Number(match[2])];
  if (hour > 23 || minute > 59) return null;
  return `${String(hour).padStart(2, '0')}:${match[2]}`;
}

type PartOfDay = 'morning' | 'afternoon' | 'evening';

function inPartOfDay(clock: string, part: PartOfDay): boolean {
  const minutes = timeToMinutes(clock);
  if (part === 'morning') return minutes < 12 * 60;
  if (part === 'afternoon') return minutes >= 12 * 60 && minutes < 17 * 60;
  return minutes >= 17 * 60;
}

async function openSlotsOn(
  doctor: CompactDoctor,
  service: CompactService,
  date: string
): Promise<CompactSlot[]> {
  const slots = await getAvailableSlotsForDate({
    clinicId: doctor.clinicId,
    doctorId: doctor.id,
    dateStr: date,
    durationMinutes: service.durationMinutes,
  });
  return slots.map((s) => ({ ...s, date, doctorId: doctor.id, serviceId: service.id }));
}

async function nextOpenDay(
  doctor: CompactDoctor,
  service: CompactService,
  fromDate: string
): Promise<{ date: string; slots: CompactSlot[] } | null> {
  const [y, m, d] = fromDate.split('-').map(Number);
  for (let i = 0; i < SEARCH_AHEAD_DAYS; i++) {
    const date = new Date(Date.UTC(y, m - 1, d + i)).toISOString().slice(0, 10);
    const slots = await openSlotsOn(doctor, service, date);
    if (slots.length > 0) return { date, slots };
  }
  return null;
}

function nearestTimes(slots: CompactSlot[], wanted: string): string[] {
  const target = timeToMinutes(wanted);
  return [...slots]
    .sort(
      (a, b) =>
        Math.abs(timeToMinutes(a.displayTime) - target) - Math.abs(timeToMinutes(b.displayTime) - target)
    )
    .slice(0, OFFER_COUNT)
    .map((s) => s.displayTime)
    .sort();
}

// "9:30 am on Thu 24 Dec", for the worksheet a patient or receptionist reads.
function plainWhen(date: string, clock: string): string {
  const [hour, minute] = clock.split(':').map(Number);
  const day = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'UTC',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).format(new Date(`${date}T12:00:00Z`));
  return `${hour % 12 || 12}:${String(minute).padStart(2, '0')} ${hour >= 12 ? 'pm' : 'am'} on ${day}`;
}

function plainDay(date: string): string {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'UTC',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).format(new Date(`${date}T12:00:00Z`));
}

// ---------------------------------------------------------------------------------------------
// Staging: nothing is saved until the patient has heard these exact details and said yes
// ---------------------------------------------------------------------------------------------

async function stageBooking(
  ctx: AgentContext,
  doctor: CompactDoctor,
  service: CompactService,
  slot: CompactSlot,
  reason?: string
): Promise<ToolResult> {
  const clinic = await Clinic.findOne({ _id: doctor.clinicId, verificationStatus: 'VERIFIED' }).lean();
  if (!clinic) {
    return { ok: false, errorCode: 'NOT_FOUND', message: 'That clinic is no longer taking bookings.' };
  }
  const startDate = new Date(slot.start);
  await assertSlotAvailableForDoctor({
    doctorId: new mongoose.Types.ObjectId(doctor.id),
    clinicId: clinic._id,
    startDate,
    endDate: new Date(startDate.getTime() + service.durationMinutes * 60_000),
  });
  const displayTime = formatDateTime(startDate, slot.timezone);
  setPendingConfirmation(
    ctx.state,
    'BOOK',
    `${service.name} with ${doctor.name} at ${clinic.name} on ${displayTime}`,
    {
      action: 'BOOK',
      clinicId: clinic._id.toString(),
      clinicName: clinic.name,
      doctorId: doctor.id,
      doctorName: doctor.name,
      serviceId: service.id,
      serviceName: service.name,
      appointmentDate: startDate.toISOString(),
      timezone: slot.timezone,
      displayTime,
      reason,
    }
  );
  return {
    ok: true,
    data: { staged: true },
    view: { kind: 'CONFIRM' },
    note: `Held ${plainWhen(slot.date, slot.displayTime)} and read it back for a yes`,
  };
}

async function loadOwnAppointment(ctx: AgentContext, appointmentId: string) {
  const appt = await Appointment.findOne({ _id: appointmentId, patientId: ctx.identity.patientId })
    .populate('clinicId', 'name')
    .populate('doctorId', 'name')
    .populate('serviceId', 'name');
  if (!appt) throw new AppError(404, 'Appointment not found', 'NOT_FOUND');
  assertPatientCanModify(appt.status);
  return appt;
}

async function stageReschedule(
  ctx: AgentContext,
  appointmentId: string,
  slot: CompactSlot
): Promise<ToolResult> {
  const appt = await loadOwnAppointment(ctx, appointmentId);
  const newStart = new Date(slot.start);
  await assertSlotAvailableForDoctor({
    doctorId: (appt.doctorId as any)._id ?? appt.doctorId,
    clinicId: (appt.clinicId as any)._id ?? appt.clinicId,
    startDate: newStart,
    endDate: new Date(newStart.getTime() + appt.durationMinutes * 60_000),
    excludeAppointmentId: appt._id.toString(),
  });
  const displayTime = formatDateTime(newStart, slot.timezone);
  const names = {
    clinicName: (appt.clinicId as any)?.name ?? 'the clinic',
    doctorName: (appt.doctorId as any)?.name ?? 'the doctor',
    serviceName: (appt.serviceId as any)?.name ?? 'your visit',
  };
  setPendingConfirmation(
    ctx.state,
    'RESCHEDULE',
    `Move ${names.serviceName} with ${names.doctorName} to ${displayTime}`,
    {
      action: 'RESCHEDULE',
      appointmentId: appt._id.toString(),
      ...names,
      appointmentDate: newStart.toISOString(),
      timezone: slot.timezone,
      displayTime,
    }
  );
  return {
    ok: true,
    data: { staged: true },
    view: { kind: 'CONFIRM' },
    note: `Held ${plainWhen(slot.date, slot.displayTime)} for the move and read it back`,
  };
}

async function stageCancellation(
  ctx: AgentContext,
  appointmentId: string,
  reason?: string
): Promise<ToolResult> {
  const appt = await loadOwnAppointment(ctx, appointmentId);
  const names = {
    clinicName: (appt.clinicId as any)?.name ?? 'the clinic',
    doctorName: (appt.doctorId as any)?.name ?? 'the doctor',
    serviceName: (appt.serviceId as any)?.name ?? 'your visit',
  };
  setPendingConfirmation(
    ctx.state,
    'CANCEL',
    `Cancel ${names.serviceName} with ${names.doctorName} on ${formatDateTime(appt.appointmentDate, appt.timezone)}`,
    {
      action: 'CANCEL',
      appointmentId: appt._id.toString(),
      ...names,
      appointmentDate: appt.appointmentDate.toISOString(),
      timezone: appt.timezone,
      reason,
    }
  );
  return {
    ok: true,
    data: { staged: true },
    view: { kind: 'CONFIRM' },
    note: 'Asked the patient to confirm the cancellation',
  };
}

// Finds a time and either holds it for confirmation or offers real alternatives.
async function findAndOffer(params: {
  ctx: AgentContext;
  doctor: CompactDoctor;
  service: CompactService;
  date?: string;
  time?: string;
  partOfDay?: PartOfDay;
  purpose: SlotPurpose;
  additional?: boolean;
}): Promise<ToolResult> {
  const { ctx, doctor, service, purpose } = params;
  const timezone = await doctorTimezone(doctor.id, ctx.identity.timezone);
  const moving = purpose.kind === 'RESCHEDULE';
  ctx.state.slotPurpose = purpose;
  ctx.state.workflowStep = 'CHECKING_AVAILABILITY';

  const offer = (slots: CompactSlot[], times: string[]) => {
    ctx.state.lastSlots = slots;
    ctx.state.offeredTimes = times;
    ctx.state.preferredDate = slots[0]?.date ?? ctx.state.preferredDate;
  };

  // Someone who already has this visit booked usually wants to move it, not hold two.
  if (!moving && !params.additional) {
    const existing = await Appointment.findOne({
      patientId: ctx.identity.patientId,
      doctorId: doctor.id,
      serviceId: service.id,
      status: { $in: ACTIVE_APPOINTMENT_STATUSES },
      appointmentDate: { $gte: new Date() },
    })
      .populate('clinicId', 'name')
      .populate('doctorId', 'name')
      .populate('serviceId', 'name')
      .lean();
    if (existing) {
      const appointment = toCompactAppointment(existing);
      ctx.state.selectedAppointment = appointment;
      if (params.date) ctx.state.preferredDate = resolveDate(params.date, timezone) ?? ctx.state.preferredDate;
      return {
        ok: true,
        data: { existingAppointment: true },
        view: { kind: 'EXISTING_APPOINTMENT', appointment },
        note: 'Patient already has this visit booked with the doctor',
      };
    }
  }

  let date: string | null = null;
  if (params.date) {
    date = resolveDate(params.date, timezone);
    if (!date) {
      return {
        ok: true,
        data: { needs: 'date' },
        view: { kind: 'ASK_DATE', doctorName: doctor.name },
        note: `Could not place "${params.date}" on the calendar`,
      };
    }
  }

  let slots: CompactSlot[];
  if (date) {
    slots = await openSlotsOn(doctor, service, date);
  } else {
    const next = await nextOpenDay(doctor, service, localDate(timezone));
    if (!next) {
      return {
        ok: true,
        data: { open: 0 },
        view: { kind: 'NO_SLOTS', doctorName: doctor.name, date: localDate(timezone), timezone, moving },
        note: `${doctor.name} has nothing open in the next ${SEARCH_AHEAD_DAYS} days`,
      };
    }
    date = next.date;
    slots = next.slots;
  }

  if (slots.length === 0) {
    const [y, m, d] = date.split('-').map(Number);
    const dayAfter = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
    const next = await nextOpenDay(doctor, service, dayAfter);
    const nextTimes = next?.slots.slice(0, OFFER_COUNT).map((s) => s.displayTime);
    if (next) offer(next.slots, nextTimes ?? []);
    return {
      ok: true,
      data: { open: 0 },
      view: {
        kind: 'NO_SLOTS',
        doctorName: doctor.name,
        date,
        timezone,
        nextDate: next?.date,
        nextTimes,
        moving,
      },
      note: `${doctor.name} is full on ${plainDay(date)}${next ? `; next opening ${plainDay(next.date)}` : ''}`,
    };
  }

  const inPart = params.partOfDay
    ? slots.filter((s) => inPartOfDay(s.displayTime, params.partOfDay!))
    : slots;
  const shortlist = inPart.length > 0 ? inPart : slots;

  const wanted = params.time ? normalizeClock(params.time) : null;
  if (wanted) {
    const [hour, minute] = wanted.split(':').map(Number);
    // "5 baje" usually means the evening when the clinic has nothing at five in the morning.
    const afternoon = hour < 12 ? `${String(hour + 12).padStart(2, '0')}:${String(minute).padStart(2, '0')}` : null;
    const exact =
      slots.find((s) => s.displayTime === wanted) ??
      (afternoon && hour <= 7 ? slots.find((s) => s.displayTime === afternoon) : undefined);

    if (exact) {
      offer(slots, [exact.displayTime]);
      return moving
        ? stageReschedule(ctx, purpose.appointmentId!, exact)
        : stageBooking(ctx, doctor, service, exact, purpose.reason);
    }

    const times = nearestTimes(slots, wanted);
    offer(slots, times);
    return {
      ok: true,
      data: { open: slots.length, requestedTimeOpen: false },
      view: {
        kind: 'SLOTS',
        doctorName: doctor.name,
        date,
        timezone,
        times,
        totalOpen: slots.length,
        requestedTime: wanted,
        moving,
      },
      note: `${plainWhen(date, wanted)} is taken; offered the nearest open times`,
    };
  }

  const times = shortlist.slice(0, OFFER_COUNT).map((s) => s.displayTime);
  offer(slots, times);
  return {
    ok: true,
    data: { open: slots.length },
    view: {
      kind: 'SLOTS',
      doctorName: doctor.name,
      date,
      timezone,
      times,
      totalOpen: shortlist.length,
      moving,
    },
    note: `Looked up ${doctor.name}: ${slots.length} open ${slots.length === 1 ? 'time' : 'times'} on ${plainDay(date)}`,
  };
}

// ---------------------------------------------------------------------------------------------
// The patient's own appointments
// ---------------------------------------------------------------------------------------------

async function upcomingAppointments(ctx: AgentContext): Promise<CompactAppointment[]> {
  const result = await listPatientAppointments(ctx.identity.patientId, { scope: 'upcoming', limit: 10 });
  const appointments = result.items.map(toCompactAppointment);
  ctx.state.lastAppointments = appointments;
  return appointments;
}

async function resolveAppointment(
  ctx: AgentContext,
  which: string | undefined,
  action: 'MOVE' | 'CANCEL'
): Promise<Resolved<CompactAppointment>> {
  const appointments = await upcomingAppointments(ctx);
  if (appointments.length === 0) {
    return { view: { kind: 'NO_APPOINTMENTS' }, note: 'No upcoming appointments' };
  }
  const settle = (appointment: CompactAppointment): Resolved<CompactAppointment> => {
    ctx.state.selectedAppointment = appointment;
    return { found: appointment };
  };
  if (appointments.length === 1) return settle(appointments[0]);

  if (which) {
    const ordinal = /first|pehl|पहल|1st/i.test(which) ? 0 : /second|doosr|dusr|दूसर|2nd/i.test(which) ? 1 : -1;
    if (ordinal >= 0 && appointments[ordinal]) return settle(appointments[ordinal]);
    const matches = bestMatches(
      appointments,
      (a) => nameScore(which, `${a.doctorName} ${a.serviceName} ${a.clinicName}`),
      0.5
    );
    if (matches.length === 1) return settle(matches[0]);
  }
  const inFocus = ctx.state.selectedAppointment;
  const stillThere = inFocus && appointments.find((a) => a.id === inFocus.id);
  if (stillThere && !which) return settle(stillThere);

  return {
    view: { kind: 'CHOOSE_APPOINTMENT', appointments, action },
    note: `${appointments.length} upcoming appointments to choose from`,
  };
}

// ---------------------------------------------------------------------------------------------
// The clinic a patient's question or update should reach
// ---------------------------------------------------------------------------------------------

export async function resolvePatientClinic(ctx: AgentContext): Promise<{
  id: mongoose.Types.ObjectId | null;
  name: string | null;
}> {
  const named = async (
    id: mongoose.Types.ObjectId | string | null | undefined
  ): Promise<{ id: mongoose.Types.ObjectId; name: string } | null> => {
    if (!id) return null;
    const clinic = await Clinic.findById(id).select('name').lean();
    return clinic ? { id: clinic._id, name: clinic.name } : null;
  };
  const patientId = ctx.identity.patientId;
  const next = await Appointment.findOne({
    patientId,
    status: { $in: ACTIVE_APPOINTMENT_STATUSES },
    appointmentDate: { $gte: new Date() },
  })
    .sort({ appointmentDate: 1 })
    .select('clinicId')
    .lean();
  const latest =
    next ??
    (await Appointment.findOne({ patientId }).sort({ appointmentDate: -1 }).select('clinicId').lean());
  const fromHistory = await named(latest ? latest.clinicId : null);
  if (fromHistory) return fromHistory;

  const discussed = await named(ctx.state.selectedClinic?.id ?? ctx.state.selectedDoctor?.clinicId);
  if (discussed) return discussed;

  // A new patient with no history: only unambiguous when CareLoop serves a single clinic.
  const verified = await Clinic.find({ verificationStatus: 'VERIFIED' }).select('name').limit(2).lean();
  if (verified.length === 1) return { id: verified[0]._id, name: verified[0].name };
  return { id: null, name: null };
}

export async function logEscalation(
  ctx: AgentContext,
  input: {
    reasonCategory: EscalationCategory;
    urgency: EscalationUrgency;
    summary: string;
    patientQuestion?: string;
    sourceOutreachId?: string | null;
    clinicId?: mongoose.Types.ObjectId | string | null;
  }
): Promise<{ id: string; clinicName: string | null }> {
  const clinic = input.clinicId
    ? { id: new mongoose.Types.ObjectId(String(input.clinicId)), name: null as string | null }
    : await resolvePatientClinic(ctx);
  if (input.clinicId) {
    clinic.name = (await Clinic.findById(input.clinicId).select('name').lean())?.name ?? null;
  }
  const escalation = await Escalation.create({
    patientId: ctx.identity.patientId,
    clinicId: clinic.id,
    voiceSessionId: ctx.sessionId,
    reasonCategory: input.reasonCategory,
    urgency: input.urgency,
    summary: input.summary.trim().slice(0, 500),
    patientQuestion: (input.patientQuestion ?? '').trim().slice(0, 800),
    sourceOutreachId: input.sourceOutreachId ?? null,
    status: 'OPEN',
  });
  await recordAuditLog({
    actorUserId: ctx.identity.userId,
    actorRole: 'PATIENT',
    action: 'ESCALATION_CREATED',
    resourceType: 'ESCALATION',
    resourceId: escalation._id.toString(),
    ipAddress: ctx.meta.ipAddress,
    userAgent: ctx.meta.userAgent,
    metadata: {
      reasonCategory: input.reasonCategory,
      urgency: input.urgency,
      clinicId: clinic.id?.toString() ?? null,
    },
  });
  ctx.emit({
    type: 'outcome',
    outcome:
      input.reasonCategory === 'EMERGENCY' || input.reasonCategory === 'URGENT_SYMPTOMS'
        ? 'EMERGENCY_GUIDANCE'
        : input.reasonCategory === 'CLINICAL_QUESTION' || input.reasonCategory === 'MISSING_INFO'
          ? 'QUESTION_FOR_CLINIC'
          : 'STAFF_HELP_REQUESTED',
    refId: escalation._id.toString(),
    label: input.summary.slice(0, 200),
  });
  return { id: escalation._id.toString(), clinicName: clinic.name };
}

export async function saveHealthUpdate(
  ctx: AgentContext,
  input: {
    source: 'VOICE_CALL' | 'FOLLOW_UP_CALL';
    summary: string;
    symptoms?: Array<{ name: string; severity?: string; duration?: string }>;
    answers?: Array<{ question: string; answer: string }>;
    flagged?: boolean;
    outreachId?: string | null;
    clinicId?: mongoose.Types.ObjectId | string | null;
  }
): Promise<{ id: string; clinicName: string | null }> {
  const clinic = input.clinicId
    ? {
        id: new mongoose.Types.ObjectId(String(input.clinicId)),
        name: (await Clinic.findById(input.clinicId).select('name').lean())?.name ?? null,
      }
    : await resolvePatientClinic(ctx);
  const update = await HealthUpdate.create({
    patientId: ctx.identity.patientId,
    clinicId: clinic.id,
    source: input.source,
    summary: input.summary.trim().slice(0, 800),
    symptoms: (input.symptoms ?? []).slice(0, 8).map((s) => ({
      name: s.name.trim().slice(0, 80),
      severity: ((SYMPTOM_SEVERITIES as readonly string[]).includes(String(s.severity).toUpperCase())
        ? String(s.severity).toUpperCase()
        : 'UNSPECIFIED') as SymptomSeverity,
      duration: (s.duration ?? '').trim().slice(0, 80),
    })),
    answers: input.answers ?? [],
    flagged: Boolean(input.flagged),
    voiceSessionId: ctx.sessionId,
    outreachId: input.outreachId ?? null,
  });
  await recordAuditLog({
    actorUserId: ctx.identity.userId,
    actorRole: 'PATIENT',
    action: 'HEALTH_UPDATE_RECORDED',
    resourceType: 'HEALTH_UPDATE',
    resourceId: update._id.toString(),
    ipAddress: ctx.meta.ipAddress,
    userAgent: ctx.meta.userAgent,
    metadata: { source: input.source, flagged: Boolean(input.flagged) },
  });
  ctx.emit({
    type: 'outcome',
    outcome: input.source === 'FOLLOW_UP_CALL' ? 'FOLLOW_UP_COMPLETED' : 'HEALTH_UPDATE_RECORDED',
    refId: update._id.toString(),
    label: input.summary.slice(0, 200),
  });
  return { id: update._id.toString(), clinicName: clinic.name };
}

// A flat phrase is what models produce reliably; how bad and how long are read out of it here.
function describeSymptom(phrase: string): { name: string; severity: string; duration: string } {
  const severity = /\b(severe|very bad|unbearable|bahut|tez|zyada|bohot)\b|बहुत|तेज़|तेज/i.test(phrase)
    ? 'SEVERE'
    : /\b(moderate|kaafi|kafi)\b|काफ़ी|काफी/i.test(phrase)
      ? 'MODERATE'
      : /\b(mild|slight|light|halka|halki|thoda|thodi)\b|हल्का|हल्की|थोड़ा|थोड़ी/i.test(phrase)
        ? 'MILD'
        : 'UNSPECIFIED';
  const duration =
    /((?:\d+|a|one|two|three|four|five|six|seven|ek|do|teen|char|paanch|few|kuch)\s*(?:dino|din|days?|hafte|hafta|weeks?|mahine|mahina|months?|ghante|hours?))/i.exec(
      phrase
    )?.[1] ?? '';
  return { name: phrase, severity, duration };
}

// ---------------------------------------------------------------------------------------------
// Committing a confirmed action, then checking the database really changed
// ---------------------------------------------------------------------------------------------

function verification(ctx: AgentContext, ok: boolean, label: string): void {
  ctx.emit({ type: 'step', agent: 'VERIFICATION', tool: 'verify_saved_record', ok, label });
}

function noteSaved(ctx: AgentContext, tool: string, label: string): void {
  ctx.emit({ type: 'step', agent: 'APPOINTMENT', tool, ok: true, label });
}

// Runs only after the supervisor has matched an explicit spoken "yes" to this exact confirmation.
export async function commitConfirmedAction(
  ctx: AgentContext,
  pending: PendingConfirmation
): Promise<ToolResult<{ appointment: CompactAppointment }>> {
  if (
    getActivePendingConfirmation(ctx.state)?.id !== pending.id ||
    ctx.state.confirmationVerifiedForId !== pending.id
  ) {
    return {
      ok: false,
      errorCode: 'CONFIRMATION_REQUIRED',
      message: 'The patient has not confirmed these details.',
    };
  }
  const { userId, patientId } = ctx.identity;
  try {
    if (pending.payload.action === 'BOOK') {
      const p = pending.payload;
      const saved = await requestPatientAppointment(
        userId,
        patientId,
        {
          clinicId: p.clinicId,
          doctorId: p.doctorId,
          serviceId: p.serviceId,
          appointmentDate: p.appointmentDate,
          timezone: p.timezone,
          reason: p.reason,
          idempotencyKey: pending.idempotencyKey,
        },
        ctx.meta
      );
      noteSaved(ctx, 'save_appointment_request', 'Saved the appointment request');
      const stored = await Appointment.findOne({ _id: saved._id, patientId })
        .select('status appointmentDate doctorId')
        .lean();
      const matches =
        Boolean(stored) &&
        stored!.appointmentDate.getTime() === new Date(p.appointmentDate).getTime() &&
        stored!.doctorId.toString() === p.doctorId &&
        ACTIVE_APPOINTMENT_STATUSES.includes(stored!.status);
      verification(ctx, matches, matches ? 'Booking found in clinic records' : 'Booking missing from clinic records');
      if (!matches) {
        return { ok: false, errorCode: 'VERIFICATION_FAILED', message: 'The booking could not be verified.' };
      }
      clearPendingConfirmation(ctx.state);
      ctx.emit({
        type: 'outcome',
        outcome: 'APPOINTMENT_REQUESTED',
        refId: saved._id.toString(),
        label: pending.summary,
      });
      return { ok: true, data: { appointment: toCompactAppointment(saved) } };
    }

    if (pending.payload.action === 'RESCHEDULE') {
      const p = pending.payload;
      const saved = await reschedulePatientAppointment(
        userId,
        patientId,
        p.appointmentId,
        { appointmentDate: p.appointmentDate, timezone: p.timezone, reason: p.reason },
        ctx.meta
      );
      noteSaved(ctx, 'save_new_time', 'Saved the new time');
      const stored = await Appointment.findOne({ _id: saved._id, patientId })
        .select('appointmentDate')
        .lean();
      const matches =
        Boolean(stored) && stored!.appointmentDate.getTime() === new Date(p.appointmentDate).getTime();
      verification(ctx, matches, matches ? 'New time found in clinic records' : 'New time missing from clinic records');
      if (!matches) {
        return { ok: false, errorCode: 'VERIFICATION_FAILED', message: 'The new time could not be verified.' };
      }
      clearPendingConfirmation(ctx.state);
      ctx.emit({
        type: 'outcome',
        outcome: 'APPOINTMENT_RESCHEDULED',
        refId: saved._id.toString(),
        label: pending.summary,
      });
      return { ok: true, data: { appointment: toCompactAppointment(saved) } };
    }

    const p = pending.payload;
    const saved = await cancelPatientAppointment(userId, patientId, p.appointmentId, p.reason, ctx.meta);
    noteSaved(ctx, 'save_cancellation', 'Saved the cancellation');
    const stored = await Appointment.findOne({ _id: saved._id, patientId }).select('status').lean();
    const matches = stored?.status === 'CANCELLED';
    verification(ctx, matches, matches ? 'Cancellation found in clinic records' : 'Cancellation missing from clinic records');
    if (!matches) {
      return { ok: false, errorCode: 'VERIFICATION_FAILED', message: 'The cancellation could not be verified.' };
    }
    clearPendingConfirmation(ctx.state);
    ctx.emit({
      type: 'outcome',
      outcome: 'APPOINTMENT_CANCELLED',
      refId: saved._id.toString(),
      label: pending.summary,
    });
    return { ok: true, data: { appointment: toCompactAppointment(saved) } };
  } catch (err) {
    if (err instanceof AppError) return { ok: false, errorCode: err.code, message: err.message };
    return { ok: false, errorCode: 'TOOL_EXECUTION_ERROR', message: 'The change could not be saved.' };
  }
}

// Open times on the day of a slot that was just lost to someone else.
export async function alternativesFor(ctx: AgentContext, pending: PendingConfirmation): Promise<string[]> {
  if (pending.payload.action !== 'BOOK') return [];
  const doctor = ctx.state.selectedDoctor;
  const service = ctx.state.selectedService;
  if (!doctor || !service) return [];
  const date = ctx.state.preferredDate ?? pending.payload.appointmentDate.slice(0, 10);
  const slots = await openSlotsOn(doctor, service, date);
  const times = slots.slice(0, OFFER_COUNT).map((s) => s.displayTime);
  ctx.state.lastSlots = slots;
  ctx.state.offeredTimes = times;
  ctx.state.slotPurpose = { kind: 'BOOK', reason: pending.payload.reason };
  return times;
}

// ---------------------------------------------------------------------------------------------
// Tool list
// ---------------------------------------------------------------------------------------------

const optionalText = (max: number) => z.string().trim().max(max).optional();
const partOfDaySchema = z.enum(['morning', 'afternoon', 'evening']).optional();
const DATE_HINT = 'YYYY-MM-DD, or today / tomorrow / a weekday name';
const TIME_HINT = '24-hour HH:MM';

const TOOL_LIST: RegisteredTool[] = [
  {
    name: 'book_appointment',
    description:
      'Find a time with a doctor and hold it for the patient to confirm. Pass whatever the patient said; leave the rest out. Call it again with the new detail when the patient answers a follow-up question.',
    parametersJson: {
      type: 'object',
      properties: {
        doctorName: { type: 'string', description: 'In English letters, without "Dr."' },
        specialty: { type: 'string', description: 'e.g. Dermatology, or "skin doctor"' },
        serviceName: { type: 'string' },
        date: { type: 'string', description: DATE_HINT },
        time: { type: 'string', description: TIME_HINT },
        partOfDay: { type: 'string', enum: ['morning', 'afternoon', 'evening'] },
        reason: { type: 'string', description: 'Why they want to be seen, in their words' },
        additional: {
          type: 'boolean',
          description: 'true only if they asked for a second appointment with the same doctor',
        },
      },
      additionalProperties: false,
    },
    schema: z.strictObject({
      doctorName: optionalText(120),
      specialty: optionalText(120),
      serviceName: optionalText(140),
      date: optionalText(40),
      time: optionalText(10),
      partOfDay: partOfDaySchema,
      reason: optionalText(500),
      additional: z.boolean().optional(),
    }),
    readOnly: true,
    execute: async (args, ctx) => {
      const doctor = await resolveDoctor(args, ctx);
      if ('view' in doctor) return { ok: true, data: { needs: 'doctor' }, view: doctor.view, note: doctor.note };
      const service = await resolveService(doctor.found, args.serviceName, ctx);
      if ('view' in service) return { ok: true, data: { needs: 'service' }, view: service.view, note: service.note };
      return findAndOffer({
        ctx,
        doctor: doctor.found,
        service: service.found,
        date: args.date ?? ctx.state.preferredDate ?? undefined,
        time: args.time,
        partOfDay: args.partOfDay,
        purpose: { kind: 'BOOK', reason: args.reason ?? ctx.state.slotPurpose?.reason },
        additional: args.additional,
      });
    },
  },
  {
    name: 'pick_slot',
    description: 'The patient chose one of the open times that were just offered.',
    parametersJson: {
      type: 'object',
      properties: {
        time: { type: 'string', description: TIME_HINT },
        date: { type: 'string', description: 'YYYY-MM-DD, only if it differs from the offered day' },
      },
      required: ['time'],
      additionalProperties: false,
    },
    schema: z.strictObject({ time: z.string().trim().max(10), date: optionalText(40) }),
    readOnly: true,
    execute: async (args, ctx) => {
      const clock = normalizeClock(args.time);
      const purpose = ctx.state.slotPurpose ?? { kind: 'BOOK' as const };
      const doctor = ctx.state.selectedDoctor;
      const service = ctx.state.selectedService;
      const slot = clock ? ctx.state.lastSlots.find((s) => s.displayTime === clock) : undefined;

      if (!slot) {
        if (clock && doctor && service && (args.date || ctx.state.preferredDate)) {
          return findAndOffer({
            ctx,
            doctor,
            service,
            date: args.date ?? ctx.state.preferredDate!,
            time: clock,
            purpose,
            additional: true,
          });
        }
        return { ok: true, data: { picked: false }, view: { kind: 'SLOT_NOT_OFFERED' }, note: 'That time was not on offer' };
      }
      if (purpose.kind === 'RESCHEDULE' && purpose.appointmentId) {
        return stageReschedule(ctx, purpose.appointmentId, slot);
      }
      if (!doctor || !service) {
        return { ok: false, errorCode: 'MISSING_INPUT', message: 'Ask which doctor the patient wants first.' };
      }
      return stageBooking(ctx, doctor, service, slot, purpose.reason);
    },
  },
  {
    name: 'move_my_appointment',
    description: 'Reschedule one of the patient’s upcoming appointments to another day or time.',
    parametersJson: {
      type: 'object',
      properties: {
        which: { type: 'string', description: 'Doctor or service name, if they have several' },
        date: { type: 'string', description: DATE_HINT },
        time: { type: 'string', description: TIME_HINT },
        partOfDay: { type: 'string', enum: ['morning', 'afternoon', 'evening'] },
      },
      additionalProperties: false,
    },
    schema: z.strictObject({
      which: optionalText(140),
      date: optionalText(40),
      time: optionalText(10),
      partOfDay: partOfDaySchema,
    }),
    readOnly: true,
    execute: async (args, ctx) => {
      const appt = await resolveAppointment(ctx, args.which, 'MOVE');
      if ('view' in appt) return { ok: true, data: { needs: 'appointment' }, view: appt.view, note: appt.note };
      const [doctorDoc, serviceDoc] = await Promise.all([
        Doctor.findById(appt.found.doctorId).lean(),
        Service.findById(appt.found.serviceId).lean(),
      ]);
      if (!doctorDoc || !serviceDoc) {
        return { ok: false, errorCode: 'NOT_FOUND', message: 'That appointment’s doctor or service no longer exists.' };
      }
      const doctor: CompactDoctor = {
        id: doctorDoc._id.toString(),
        clinicId: doctorDoc.clinicId.toString(),
        clinicName: appt.found.clinicName,
        name: doctorDoc.name,
        specialty: doctorDoc.specialty,
      };
      ctx.state.selectedDoctor = doctor;
      const service = { ...toCompactService(serviceDoc), durationMinutes: appt.found.durationMinutes };
      ctx.state.selectedService = service;
      return findAndOffer({
        ctx,
        doctor,
        service,
        date: args.date,
        time: args.time,
        partOfDay: args.partOfDay,
        purpose: { kind: 'RESCHEDULE', appointmentId: appt.found.id },
      });
    },
  },
  {
    name: 'cancel_my_appointment',
    description: 'Cancel one of the patient’s upcoming appointments. The patient is asked to confirm.',
    parametersJson: {
      type: 'object',
      properties: {
        which: { type: 'string', description: 'Doctor or service name, if they have several' },
        reason: { type: 'string' },
      },
      additionalProperties: false,
    },
    schema: z.strictObject({ which: optionalText(140), reason: optionalText(500) }),
    readOnly: true,
    execute: async (args, ctx) => {
      const appt = await resolveAppointment(ctx, args.which, 'CANCEL');
      if ('view' in appt) return { ok: true, data: { needs: 'appointment' }, view: appt.view, note: appt.note };
      return stageCancellation(ctx, appt.found.id, args.reason);
    },
  },
  {
    name: 'my_appointments',
    description: 'Read out the patient’s upcoming appointments and whether the clinic has confirmed them.',
    parametersJson: { type: 'object', properties: {}, additionalProperties: false },
    schema: z.strictObject({}),
    readOnly: true,
    execute: async (_args, ctx) => {
      const appointments = await upcomingAppointments(ctx);
      if (appointments.length === 1) ctx.state.selectedAppointment = appointments[0];
      return {
        ok: true,
        data: { count: appointments.length },
        view: appointments.length > 0 ? { kind: 'APPOINTMENTS', appointments } : { kind: 'NO_APPOINTMENTS' },
        note: `${appointments.length} upcoming ${appointments.length === 1 ? 'appointment' : 'appointments'}`,
      };
    },
  },
  {
    name: 'preparation_info',
    description:
      'Clinic-approved preparation instructions for the patient’s appointment, or for a named service.',
    parametersJson: {
      type: 'object',
      properties: {
        serviceName: { type: 'string' },
        which: { type: 'string', description: 'Which appointment, if they have several' },
      },
      additionalProperties: false,
    },
    schema: z.strictObject({ serviceName: optionalText(140), which: optionalText(140) }),
    readOnly: true,
    execute: async (args, ctx) => {
      if (args.serviceName) {
        const clinicIds = [...(await loadDirectory()).clinics.keys()];
        const docs = await Service.find({ clinicId: { $in: clinicIds }, active: true }).limit(200).lean();
        const [match] = bestMatches(docs, (s) => nameScore(args.serviceName!, s.name), 0.5);
        if (match) {
          const text = (match.preparationInstructions ?? '').trim();
          return {
            ok: true,
            data: { available: text.length > 0 },
            view: { kind: 'PREP', serviceName: match.name, instructions: text || null },
            note: `Looked up preparation for ${match.name}`,
          };
        }
      }
      const appointments = await upcomingAppointments(ctx);
      const appointment =
        appointments.length === 1
          ? appointments[0]
          : (appointments.find((a) => a.id === ctx.state.selectedAppointment?.id) ??
            (args.which
              ? bestMatches(appointments, (a) => nameScore(args.which!, `${a.doctorName} ${a.serviceName}`), 0.5)[0]
              : appointments[0]));
      if (!appointment) {
        return { ok: true, data: { available: false }, view: { kind: 'NO_APPOINTMENTS' }, note: 'No appointment to prepare for' };
      }
      const service = await Service.findById(appointment.serviceId).select('preparationInstructions').lean();
      const text = (appointment.preparationInstructions || service?.preparationInstructions || '').trim();
      return {
        ok: true,
        data: { available: text.length > 0 },
        view: { kind: 'PREP', serviceName: appointment.serviceName, instructions: text || null },
        note: `Looked up preparation for ${appointment.serviceName}`,
      };
    },
  },
  {
    name: 'find_doctors',
    description: 'List doctors at verified clinics, optionally by name, specialty or clinic.',
    parametersJson: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'In English letters' },
        specialty: { type: 'string' },
        clinicName: { type: 'string' },
      },
      additionalProperties: false,
    },
    schema: z.strictObject({
      name: optionalText(120),
      specialty: optionalText(120),
      clinicName: optionalText(160),
    }),
    readOnly: true,
    execute: async (args, ctx) => {
      const directory = await loadDirectory();
      let doctors = directory.doctors;
      if (args.clinicName) {
        const inClinic = bestMatches(doctors, (d) => nameScore(args.clinicName!, d.clinicName), 0.6);
        if (inClinic.length > 0) doctors = inClinic;
      }
      if (args.specialty) {
        doctors = doctors.filter((d) => specialtyMatcher(args.specialty!)(d.specialty));
        ctx.state.specialty = args.specialty;
      }
      if (args.name) {
        const named = bestMatches(doctors, (d) => nameScore(args.name!, d.name), 0.6);
        if (named.length > 0) doctors = named;
      }
      ctx.state.lastDoctors = doctors.slice(0, 5);
      ctx.state.workflowStep = 'DISCOVERING';
      if (doctors.length === 1) ctx.state.selectedDoctor = doctors[0];
      return {
        ok: true,
        data: { count: doctors.length },
        view:
          doctors.length > 0
            ? { kind: 'DOCTORS', doctors: doctors.slice(0, 5) }
            : { kind: 'NO_DOCTORS', specialty: args.specialty },
        note: `Found ${doctors.length} ${doctors.length === 1 ? 'doctor' : 'doctors'}`,
      };
    },
  },
  {
    name: 'find_clinics',
    description: 'List the verified clinics in CareLoop, optionally by name, city or specialty.',
    parametersJson: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        city: { type: 'string' },
        specialty: { type: 'string' },
      },
      additionalProperties: false,
    },
    schema: z.strictObject({
      name: optionalText(160),
      city: optionalText(100),
      specialty: optionalText(120),
    }),
    readOnly: true,
    execute: async (args, ctx) => {
      const directory = await loadDirectory();
      let clinics = [...directory.clinics.values()];
      if (args.city) {
        const city = args.city.toLowerCase();
        clinics = clinics.filter(
          (c) => c.address.city.toLowerCase().includes(city) || nameScore(args.city!, c.address.city) >= 0.7
        );
      }
      if (args.specialty) {
        const matches = specialtyMatcher(args.specialty);
        const withSpecialty = new Set(
          directory.doctors.filter((d) => matches(d.specialty)).map((d) => d.clinicId)
        );
        clinics = clinics.filter((c) => withSpecialty.has(c._id.toString()));
      }
      if (args.name) {
        const named = bestMatches(clinics, (c) => nameScore(args.name!, c.name), 0.6);
        if (named.length > 0) clinics = named;
      }
      const compact = clinics.map(toCompactClinic);
      ctx.state.lastClinics = compact.slice(0, 5);
      ctx.state.workflowStep = 'DISCOVERING';
      if (compact.length === 1) ctx.state.selectedClinic = compact[0];
      return {
        ok: true,
        data: { count: compact.length },
        view: { kind: 'CLINICS', clinics: compact.slice(0, 5) },
        note: `Found ${compact.length} ${compact.length === 1 ? 'clinic' : 'clinics'}`,
      };
    },
  },
  {
    name: 'clinic_info',
    description: 'Address, phone number, doctor hours and services of a clinic.',
    parametersJson: {
      type: 'object',
      properties: { clinicName: { type: 'string' } },
      additionalProperties: false,
    },
    schema: z.strictObject({ clinicName: optionalText(160) }),
    readOnly: true,
    execute: async (args, ctx) => {
      const directory = await loadDirectory();
      const all = [...directory.clinics.values()];
      let clinic: any = null;
      if (args.clinicName) {
        [clinic] = bestMatches(all, (c) => nameScore(args.clinicName!, c.name), 0.5);
      }
      clinic ??= directory.clinics.get(ctx.state.selectedClinic?.id ?? '') ?? null;
      clinic ??= directory.clinics.get((await resolvePatientClinic(ctx)).id?.toString() ?? '') ?? null;
      if (!clinic) {
        const compact = all.map(toCompactClinic);
        ctx.state.lastClinics = compact.slice(0, 5);
        return {
          ok: true,
          data: { needs: 'clinic' },
          view: { kind: 'CLINICS', clinics: compact.slice(0, 5) },
          note: 'Asked which clinic',
        };
      }
      const [windows, services] = await Promise.all([
        Availability.find({ clinicId: clinic._id, active: true }).select('dayOfWeek startTime endTime').lean(),
        Service.find({ clinicId: clinic._id, active: true }).select('name').sort({ name: 1 }).lean(),
      ]);
      const compact = toCompactClinic(clinic);
      ctx.state.selectedClinic = compact;
      return {
        ok: true,
        data: { clinic: compact.name },
        view: {
          kind: 'CLINIC_INFO',
          clinic: compact,
          street: clinic.address.street,
          hours:
            windows.length > 0
              ? {
                  days: [...new Set(windows.map((w) => w.dayOfWeek))].sort(),
                  start: windows.map((w) => w.startTime).sort()[0],
                  end: windows.map((w) => w.endTime).sort().at(-1)!,
                }
              : null,
          doctorCount: directory.doctors.filter((d) => d.clinicId === compact.id).length,
          services: services.map((s) => s.name),
        },
        note: `Looked up ${compact.name}`,
      };
    },
  },
  {
    name: 'clinic_services',
    description: 'The services a clinic offers.',
    parametersJson: {
      type: 'object',
      properties: { clinicName: { type: 'string' } },
      additionalProperties: false,
    },
    schema: z.strictObject({ clinicName: optionalText(160) }),
    readOnly: true,
    execute: async (args, ctx) => {
      const directory = await loadDirectory();
      const all = [...directory.clinics.values()];
      let clinic: any = args.clinicName
        ? bestMatches(all, (c) => nameScore(args.clinicName!, c.name), 0.5)[0]
        : null;
      clinic ??= directory.clinics.get(ctx.state.selectedClinic?.id ?? '') ?? null;
      clinic ??= directory.clinics.get((await resolvePatientClinic(ctx)).id?.toString() ?? '') ?? null;
      if (!clinic) {
        const compact = all.map(toCompactClinic);
        ctx.state.lastClinics = compact.slice(0, 5);
        return { ok: true, data: { needs: 'clinic' }, view: { kind: 'CLINICS', clinics: compact.slice(0, 5) }, note: 'Asked which clinic' };
      }
      const docs = await Service.find({ clinicId: clinic._id, active: true }).sort({ name: 1 }).lean();
      ctx.state.lastServices = docs.map(toCompactService);
      ctx.state.selectedClinic = toCompactClinic(clinic);
      return {
        ok: true,
        data: { count: docs.length },
        view: {
          kind: 'SERVICES',
          clinicName: clinic.name,
          services: docs.map((s) => ({ name: s.name, minutes: s.durationMinutes })),
        },
        note: `${clinic.name} lists ${docs.length} ${docs.length === 1 ? 'service' : 'services'}`,
      };
    },
  },
  {
    name: 'record_health_update',
    description:
      'Write down what the patient says about how they feel, for their clinician to read. Use their own words. Never add a diagnosis, cause or advice.',
    parametersJson: {
      type: 'object',
      properties: {
        summary: { type: 'string', description: 'What the patient reported, in plain words' },
        symptoms: {
          type: 'array',
          items: { type: 'string' },
          description: 'One short phrase per symptom, e.g. "cough for 2 days", "mild fever at night"',
        },
        questionForDoctor: { type: 'string', description: 'Only if they asked the doctor something' },
      },
      required: ['summary'],
      additionalProperties: false,
    },
    schema: z.strictObject({
      summary: z.string().trim().min(2).max(800),
      symptoms: z.array(z.string().trim().min(1).max(120)).max(8).optional(),
      questionForDoctor: optionalText(600),
    }),
    readOnly: false,
    execute: async (args, ctx) => {
      const saved = await saveHealthUpdate(ctx, {
        source: 'VOICE_CALL',
        summary: args.summary,
        symptoms: (args.symptoms ?? []).map(describeSymptom),
      });
      if (args.questionForDoctor) {
        await logEscalation(ctx, {
          reasonCategory: 'CLINICAL_QUESTION',
          urgency: 'MEDIUM',
          summary: 'Question for the clinician, asked while reporting symptoms.',
          patientQuestion: args.questionForDoctor,
        });
      }
      return {
        ok: true,
        data: { saved: true },
        view: {
          kind: 'HEALTH_UPDATE_SAVED',
          clinicName: saved.clinicName,
          questionSent: Boolean(args.questionForDoctor),
        },
        note: 'Health update added to the patient’s timeline',
      };
    },
  },
  {
    name: 'ask_clinic_question',
    description:
      'Pass a question to the patient’s clinician when it needs medical judgement (medicines, doses, test results, whether something is normal). Never answer it yourself.',
    parametersJson: {
      type: 'object',
      properties: { question: { type: 'string', description: 'The question in the patient’s words' } },
      required: ['question'],
      additionalProperties: false,
    },
    schema: z.strictObject({ question: z.string().trim().min(3).max(600) }),
    readOnly: false,
    execute: async (args, ctx) => {
      const saved = await logEscalation(ctx, {
        reasonCategory: 'CLINICAL_QUESTION',
        urgency: 'MEDIUM',
        summary: 'Patient has a question for the clinician.',
        patientQuestion: args.question,
      });
      ctx.state.workflowStep = 'ESCALATED';
      return {
        ok: true,
        data: { saved: true },
        view: { kind: 'QUESTION_SENT', clinicName: saved.clinicName },
        note: 'Question added to the clinic’s response queue',
      };
    },
  },
  {
    name: 'request_staff_help',
    description: 'Log a request for clinic staff to contact the patient (complaints, billing, anything else).',
    parametersJson: {
      type: 'object',
      properties: {
        reason: { type: 'string', description: 'What they need help with' },
        urgency: { type: 'string', enum: ['LOW', 'MEDIUM', 'HIGH'] },
      },
      required: ['reason'],
      additionalProperties: false,
    },
    schema: z.strictObject({
      reason: z.string().trim().min(3).max(500),
      urgency: z.enum(['LOW', 'MEDIUM', 'HIGH']).optional(),
    }),
    readOnly: false,
    execute: async (args, ctx) => {
      const saved = await logEscalation(ctx, {
        reasonCategory: 'STAFF_REQUEST',
        urgency: args.urgency ?? 'MEDIUM',
        summary: 'Patient asked to be contacted by clinic staff.',
        patientQuestion: args.reason,
      });
      ctx.state.workflowStep = 'ESCALATED';
      return {
        ok: true,
        data: { saved: true },
        view: { kind: 'STAFF_REQUEST_SENT', clinicName: saved.clinicName },
        note: 'Request added to the clinic’s queue',
      };
    },
  },
  {
    name: 'handoff',
    description: 'Pass this request to another agent when your own tools do not cover it.',
    parametersJson: {
      type: 'object',
      properties: {
        agent: { type: 'string', enum: ['APPOINTMENT', 'INFORMATION', 'INTAKE', 'HUMAN_ESCALATION'] },
      },
      required: ['agent'],
      additionalProperties: false,
    },
    schema: z.strictObject({
      agent: z.enum(['APPOINTMENT', 'INFORMATION', 'INTAKE', 'HUMAN_ESCALATION']),
    }),
    readOnly: true,
    execute: async (args) => ({
      ok: true,
      data: { handoff: args.agent as AgentType },
      note: `Handed over to the ${String(args.agent).toLowerCase().replace('_', ' ')} agent`,
    }),
  },
];

const TOOL_MAP = new Map<string, RegisteredTool>(TOOL_LIST.map((t) => [t.name, t]));

// Models often send null for optional fields, and Groq rejects the whole reply unless the schema
// allows it, including inside nested objects. executeRegisteredTool drops those nulls again.
type JsonSchema = Record<string, any>;

function allowNullForOptional(schema: JsonSchema): JsonSchema {
  if (schema.type === 'array' && schema.items) {
    return { ...schema, items: allowNullForOptional(schema.items) };
  }
  if (schema.type !== 'object' || !schema.properties) return schema;
  const required: string[] = schema.required ?? [];
  return {
    ...schema,
    properties: Object.fromEntries(
      Object.entries(schema.properties as Record<string, JsonSchema>).map(([name, raw]) => {
        const prop = allowNullForOptional(raw);
        return [
          name,
          required.includes(name)
            ? prop
            : {
                ...prop,
                type: [prop.type, 'null'],
                ...(prop.enum ? { enum: [...prop.enum, null] } : {}),
              },
        ];
      })
    ),
  };
}

export function getGroqToolDefinitions(allowedToolNames: string[]): GroqToolDefinition[] {
  const defs: GroqToolDefinition[] = [];
  for (const name of allowedToolNames) {
    const tool = TOOL_MAP.get(name);
    if (!tool) continue;
    defs.push({
      type: 'function',
      function: {
        name: tool.name,
        description: tool.description,
        parameters: allowNullForOptional(tool.parametersJson),
      },
    });
  }
  return defs;
}

function verifyPatientContext(ctx: AgentContext): void {
  if (ctx.role !== 'PATIENT' || !ctx.identity.patientId || !ctx.identity.userId) {
    throw new AppError(403, 'Unauthorized tool execution context', 'FORBIDDEN');
  }
}

async function withTimeout<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) throw new AppError(499, 'Operation cancelled', 'ABORTED');
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new AppError(504, 'Tool execution timed out', 'TOOL_TIMEOUT')),
      TOOL_TIMEOUT_MS
    );
    const onAbort = () => {
      clearTimeout(timer);
      reject(new AppError(499, 'Operation cancelled', 'ABORTED'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
        reject(err);
      }
    );
  });
}

async function runTool(tool: RegisteredTool, args: unknown, ctx: AgentContext): Promise<ToolResult> {
  // Safe bounded retry: at most once, and only for lookups that change nothing.
  const maxAttempts = tool.readOnly ? 2 : 1;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      // Interrupting the assistant must not abandon a save halfway and lose its result.
      const signal = tool.readOnly ? ctx.signal : new AbortController().signal;
      return await withTimeout(tool.execute(args, ctx), signal);
    } catch (err) {
      if (err instanceof AppError) {
        if (err.code === 'ABORTED') return { ok: false, errorCode: 'ABORTED', message: 'Operation cancelled.' };
        if (err.code === 'TOOL_TIMEOUT' && attempt < maxAttempts) continue;
        return { ok: false, errorCode: err.code, message: err.message };
      }
      if (attempt < maxAttempts) continue;
      return {
        ok: false,
        errorCode: 'TOOL_EXECUTION_ERROR',
        message: 'Unable to complete that operation right now.',
      };
    }
  }
  return { ok: false, errorCode: 'TOOL_EXECUTION_ERROR', message: 'Operation failed.' };
}

export async function executeRegisteredTool(
  name: string,
  rawArgs: unknown,
  ctx: AgentContext,
  allowedToolNames?: string[]
): Promise<ToolResult> {
  const deny = async (reason: string) =>
    recordAuditLog({
      actorUserId: ctx.identity?.userId ?? null,
      actorRole: ctx.role,
      action: 'TOOL_ACCESS_DENIED',
      resourceType: 'TOOL',
      resourceId: name,
      ipAddress: ctx.meta.ipAddress,
      userAgent: ctx.meta.userAgent,
      metadata: { reason },
    });

  try {
    verifyPatientContext(ctx);
  } catch (err) {
    await deny('INVALID_CONTEXT');
    return { ok: false, errorCode: 'FORBIDDEN', message: err instanceof Error ? err.message : 'Forbidden' };
  }

  const tool = TOOL_MAP.get(name);
  if (!tool) {
    return { ok: false, errorCode: 'UNKNOWN_TOOL', message: `Tool "${name}" is not registered.` };
  }
  if (allowedToolNames && !allowedToolNames.includes(name)) {
    await deny('NOT_ALLOWED_FOR_AGENT');
    return {
      ok: false,
      errorCode: 'TOOL_NOT_ALLOWED',
      message: `Tool "${name}" is not permitted for this agent. Use handoff instead.`,
    };
  }

  // Models often send "" or null for optional fields they have no value for.
  const givenArgs =
    rawArgs && typeof rawArgs === 'object'
      ? Object.fromEntries(
          Object.entries(rawArgs).filter(
            ([, v]) => v !== '' && v !== null && !(Array.isArray(v) && v.length === 0)
          )
        )
      : {};
  const parsed = tool.schema.safeParse(givenArgs);
  if (!parsed.success) {
    const detail = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    return { ok: false, errorCode: 'INVALID_INPUT', message: `Invalid tool input: ${detail}` };
  }

  const result = await runTool(tool, parsed.data, ctx);
  if (!(result.ok === false && result.errorCode === 'ABORTED')) {
    ctx.emit({
      type: 'step',
      agent: ctx.state.activeAgent ?? 'GENERAL',
      tool: name,
      ok: result.ok,
      label: result.note ?? (result.ok ? name.replace(/_/g, ' ') : result.message),
    });
  }
  return result;
}
