import mongoose from 'mongoose';
import { z, type ZodType } from 'zod';
import { AppError } from '../middleware/errorHandler';
import { Appointment } from '../models/Appointment';
import { Clinic } from '../models/Clinic';
import { Doctor } from '../models/Doctor';
import {
  ESCALATION_CATEGORIES,
  ESCALATION_URGENCIES,
  Escalation,
} from '../models/Escalation';
import { Service } from '../models/Service';
import { recordAuditLog } from '../services/audit.service';
import { getDoctorAvailableSlots } from '../services/catalog.service';
import {
  cancelPatientAppointment,
  getPatientAppointmentById,
  listPatientAppointments,
  requestPatientAppointment,
  reschedulePatientAppointment,
} from '../services/patient.service';
import {
  assertPatientCanModify,
  assertSlotAvailableForDoctor,
  isValidTimeZone,
} from '../utils/schedule';
import {
  clearPendingConfirmation,
  getActivePendingConfirmation,
  setPendingConfirmation,
} from './conversationState';
import type { GroqToolDefinition } from './groqToolRunner';
import type {
  AgentContext,
  CompactAppointment,
  CompactClinic,
  CompactDoctor,
  CompactService,
  CompactSlot,
  ToolResult,
} from './types';

const TOOL_TIMEOUT_MS = 8_000;
const objectIdSchema = z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid identifier');

interface RegisteredTool {
  name: string;
  description: string;
  parametersJson: Record<string, unknown>;
  schema: ZodType;
  readOnly: boolean;
  execute: (args: any, ctx: AgentContext) => Promise<ToolResult>;
}

function escapeRegex(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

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

function toCompactDoctor(doc: any): CompactDoctor {
  return {
    id: doc._id.toString(),
    clinicId: doc.clinicId.toString(),
    name: doc.name,
    specialty: doc.specialty,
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
    clinicName: doc.clinicId?.name ?? 'Clinic',
    doctorId: (doc.doctorId?._id ?? doc.doctorId).toString(),
    doctorName: doc.doctorId?.name ?? 'Doctor',
    serviceId: (doc.serviceId?._id ?? doc.serviceId).toString(),
    serviceName: doc.serviceId?.name ?? 'Service',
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

async function withTimeout<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    throw new AppError(499, 'Operation cancelled', 'ABORTED');
  }
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new AppError(504, 'Tool execution timed out', 'TOOL_TIMEOUT'));
    }, TOOL_TIMEOUT_MS);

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

function verifyPatientContext(ctx: AgentContext): void {
  if (ctx.role !== 'PATIENT' || !ctx.identity.patientId || !ctx.identity.userId) {
    throw new AppError(403, 'Unauthorized tool execution context', 'FORBIDDEN');
  }
}

const TOOL_LIST: RegisteredTool[] = [
  {
    name: 'search_clinics',
    description:
      'Search verified clinics in CareLoop. Optionally filter by name, city, or specialty.',
    parametersJson: {
      type: 'object',
      properties: {
        search: { type: 'string', description: 'Clinic name keyword' },
        city: { type: 'string', description: 'City name provided by patient' },
        specialty: { type: 'string', description: 'Medical specialty such as Dermatology' },
      },
      additionalProperties: false,
    },
    schema: z.strictObject({
      search: z.string().trim().max(120).optional(),
      city: z.string().trim().max(100).optional(),
      specialty: z.string().trim().max(120).optional(),
    }),
    readOnly: true,
    execute: async (args, ctx) => {
      const filter: Record<string, unknown> = { verificationStatus: 'VERIFIED' };
      if (args.search) {
        filter.name = { $regex: escapeRegex(args.search), $options: 'i' };
      }
      if (args.city) {
        filter['address.city'] = { $regex: escapeRegex(args.city), $options: 'i' };
      }
      if (args.specialty) {
        const specRegex = { $regex: escapeRegex(args.specialty), $options: 'i' };
        const [docClinicIds, svcClinicIds] = await Promise.all([
          Doctor.distinct('clinicId', { active: true, specialty: specRegex }),
          Service.distinct('clinicId', { active: true, specialty: specRegex }),
        ]);
        const matchedIds = [...docClinicIds, ...svcClinicIds];
        if (matchedIds.length === 0) {
          ctx.state.lastClinics = [];
          return { ok: true, data: { clinics: [], message: 'No verified clinics match that specialty.' } };
        }
        filter._id = { $in: matchedIds };
        ctx.state.specialty = args.specialty;
      }
      if (args.city) {
        ctx.state.locationHint = args.city;
      }

      const docs = await Clinic.find(filter)
        .select('name address contactDetails verificationStatus')
        .sort({ name: 1 })
        .limit(10)
        .lean();

      const clinics = docs.map(toCompactClinic);
      ctx.state.lastClinics = clinics;
      if (clinics.length === 1) ctx.state.selectedClinic = clinics[0];
      ctx.state.workflowStep = 'DISCOVERING_CLINIC';
      return { ok: true, data: { clinics } };
    },
  },
  {
    name: 'get_clinic_details',
    description: 'Retrieve verified clinic address, contact details, and active services count.',
    parametersJson: {
      type: 'object',
      properties: { clinicId: { type: 'string' } },
      required: ['clinicId'],
      additionalProperties: false,
    },
    schema: z.strictObject({ clinicId: objectIdSchema }),
    readOnly: true,
    execute: async (args, ctx) => {
      const clinic = await Clinic.findOne({ _id: args.clinicId, verificationStatus: 'VERIFIED' })
        .select('name address contactDetails verificationStatus')
        .lean();
      if (!clinic) {
        return { ok: false, errorCode: 'NOT_FOUND', message: 'Verified clinic not found.' };
      }
      const [activeDoctors, activeServices] = await Promise.all([
        Doctor.countDocuments({ clinicId: clinic._id, active: true }),
        Service.countDocuments({ clinicId: clinic._id, active: true }),
      ]);
      const compact = toCompactClinic(clinic);
      ctx.state.selectedClinic = compact;
      return {
        ok: true,
        data: {
          clinic: compact,
          address: clinic.address,
          contactDetails: clinic.contactDetails,
          activeDoctors,
          activeServices,
        },
      };
    },
  },
  {
    name: 'search_doctors',
    description:
      'Search active doctors belonging to verified clinics. Optionally filter by clinicId or specialty.',
    parametersJson: {
      type: 'object',
      properties: {
        clinicId: { type: 'string' },
        specialty: { type: 'string' },
      },
      additionalProperties: false,
    },
    schema: z.strictObject({
      clinicId: objectIdSchema.optional(),
      specialty: z.string().trim().max(120).optional(),
    }),
    readOnly: true,
    execute: async (args, ctx) => {
      const clinicFilter: Record<string, unknown> = { verificationStatus: 'VERIFIED' };
      if (args.clinicId) clinicFilter._id = args.clinicId;

      const verifiedClinics = await Clinic.find(clinicFilter).select('_id name').lean();
      if (verifiedClinics.length === 0) {
        return { ok: true, data: { doctors: [] } };
      }
      const clinicMap = new Map(verifiedClinics.map((c) => [c._id.toString(), c.name]));

      const filter: Record<string, unknown> = {
        clinicId: { $in: verifiedClinics.map((c) => c._id) },
        active: true,
      };
      if (args.specialty) {
        filter.specialty = { $regex: escapeRegex(args.specialty), $options: 'i' };
        ctx.state.specialty = args.specialty;
      }

      const docs = await Doctor.find(filter).sort({ name: 1 }).limit(15).lean();
      const doctors = docs.map((d) => ({
        ...toCompactDoctor(d),
        clinicName: clinicMap.get(d.clinicId.toString()) ?? 'Clinic',
      }));
      ctx.state.lastDoctors = docs.map(toCompactDoctor);
      if (ctx.state.lastDoctors.length === 1) {
        ctx.state.selectedDoctor = ctx.state.lastDoctors[0];
      }
      ctx.state.workflowStep = 'DISCOVERING_DOCTOR';
      return { ok: true, data: { doctors } };
    },
  },
  {
    name: 'get_doctor_details',
    description: 'Retrieve an active doctor’s details and affiliated verified clinic.',
    parametersJson: {
      type: 'object',
      properties: { doctorId: { type: 'string' } },
      required: ['doctorId'],
      additionalProperties: false,
    },
    schema: z.strictObject({ doctorId: objectIdSchema }),
    readOnly: true,
    execute: async (args, ctx) => {
      const doc = await Doctor.findOne({ _id: args.doctorId, active: true }).lean();
      if (!doc) {
        return { ok: false, errorCode: 'NOT_FOUND', message: 'Active doctor not found.' };
      }
      const clinic = await Clinic.findOne({
        _id: doc.clinicId,
        verificationStatus: 'VERIFIED',
      })
        .select('name address contactDetails verificationStatus')
        .lean();
      if (!clinic) {
        return { ok: false, errorCode: 'NOT_FOUND', message: 'Doctor clinic is not verified.' };
      }
      ctx.state.selectedDoctor = toCompactDoctor(doc);
      ctx.state.selectedClinic = toCompactClinic(clinic);
      return { ok: true, data: { doctor: ctx.state.selectedDoctor, clinic: ctx.state.selectedClinic } };
    },
  },
  {
    name: 'search_services',
    description: 'Search active clinic services. Optionally filter by clinicId, specialty, or keyword.',
    parametersJson: {
      type: 'object',
      properties: {
        clinicId: { type: 'string' },
        specialty: { type: 'string' },
        search: { type: 'string' },
      },
      additionalProperties: false,
    },
    schema: z.strictObject({
      clinicId: objectIdSchema.optional(),
      specialty: z.string().trim().max(120).optional(),
      search: z.string().trim().max(120).optional(),
    }),
    readOnly: true,
    execute: async (args, ctx) => {
      const clinicFilter: Record<string, unknown> = { verificationStatus: 'VERIFIED' };
      if (args.clinicId) clinicFilter._id = args.clinicId;
      const verifiedClinics = await Clinic.find(clinicFilter).select('_id').lean();
      if (verifiedClinics.length === 0) {
        return { ok: true, data: { services: [] } };
      }

      const filter: Record<string, unknown> = {
        clinicId: { $in: verifiedClinics.map((c) => c._id) },
        active: true,
      };
      if (args.specialty) filter.specialty = { $regex: escapeRegex(args.specialty), $options: 'i' };
      if (args.search) filter.name = { $regex: escapeRegex(args.search), $options: 'i' };

      const docs = await Service.find(filter).sort({ name: 1 }).limit(15).lean();
      const services = docs.map(toCompactService);
      ctx.state.lastServices = services;
      ctx.state.workflowStep = 'SELECTING_SERVICE';
      return { ok: true, data: { services } };
    },
  },
  {
    name: 'get_service_details',
    description: 'Retrieve details and preparation instructions for an active clinic service.',
    parametersJson: {
      type: 'object',
      properties: { serviceId: { type: 'string' } },
      required: ['serviceId'],
      additionalProperties: false,
    },
    schema: z.strictObject({ serviceId: objectIdSchema }),
    readOnly: true,
    execute: async (args, ctx) => {
      const svc = await Service.findOne({ _id: args.serviceId, active: true }).lean();
      if (!svc) {
        return { ok: false, errorCode: 'NOT_FOUND', message: 'Active service not found.' };
      }
      const clinic = await Clinic.findOne({
        _id: svc.clinicId,
        verificationStatus: 'VERIFIED',
      })
        .select('_id')
        .lean();
      if (!clinic) {
        return { ok: false, errorCode: 'NOT_FOUND', message: 'Service clinic is not verified.' };
      }
      const compact = toCompactService(svc);
      ctx.state.selectedService = compact;
      return { ok: true, data: { service: compact } };
    },
  },
  {
    name: 'check_doctor_availability',
    description:
      'Retrieve real available appointment slots for a doctor and service on a specific date (YYYY-MM-DD).',
    parametersJson: {
      type: 'object',
      properties: {
        doctorId: { type: 'string' },
        serviceId: { type: 'string' },
        date: { type: 'string', description: 'YYYY-MM-DD' },
      },
      required: ['doctorId', 'serviceId', 'date'],
      additionalProperties: false,
    },
    schema: z.strictObject({
      doctorId: objectIdSchema,
      serviceId: objectIdSchema,
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD'),
    }),
    readOnly: true,
    execute: async (args, ctx) => {
      const result = await getDoctorAvailableSlots({
        doctorId: args.doctorId,
        serviceId: args.serviceId,
        dateStr: args.date,
      });
      const compactSlots: CompactSlot[] = result.slots.map((s) => ({
        start: s.start,
        end: s.end,
        timezone: s.timezone,
        displayTime: s.displayTime,
        date: args.date,
        doctorId: result.doctorId,
        serviceId: result.serviceId,
      }));
      ctx.state.preferredDate = args.date;
      ctx.state.lastSlots = compactSlots;
      // Preserve active doctor/service selection from availability check so follow-up booking stays seamless.
      const matchedDoc = ctx.state.lastDoctors.find((d) => d.id === result.doctorId);
      if (matchedDoc) ctx.state.selectedDoctor = matchedDoc;
      const matchedSvc = ctx.state.lastServices.find((s) => s.id === result.serviceId);
      if (matchedSvc) ctx.state.selectedService = matchedSvc;
      ctx.state.workflowStep = 'CHECKING_AVAILABILITY';
      return {
        ok: true,
        data: {
          doctorId: result.doctorId,
          serviceId: result.serviceId,
          durationMinutes: result.durationMinutes,
          date: result.date,
          slots: compactSlots.slice(0, 12),
          totalAvailable: compactSlots.length,
        },
      };
    },
  },
  {
    name: 'get_patient_appointments',
    description: 'Retrieve the authenticated patient’s own appointments.',
    parametersJson: {
      type: 'object',
      properties: {
        scope: { type: 'string', enum: ['upcoming', 'history', 'all'] },
      },
      additionalProperties: false,
    },
    schema: z.strictObject({
      scope: z.enum(['upcoming', 'history', 'all']).optional(),
    }),
    readOnly: true,
    execute: async (args, ctx) => {
      const res = await listPatientAppointments(ctx.identity.patientId, {
        scope: args.scope ?? 'upcoming',
        limit: 10,
      });
      const appointments = res.items.map(toCompactAppointment);
      ctx.state.lastAppointments = appointments;
      return { ok: true, data: { appointments, total: res.pagination.total } };
    },
  },
  {
    name: 'get_preparation_instructions',
    description:
      'Retrieve clinic-approved preparation instructions for the patient’s appointment or a service.',
    parametersJson: {
      type: 'object',
      properties: {
        appointmentId: { type: 'string' },
        serviceId: { type: 'string' },
      },
      additionalProperties: false,
    },
    schema: z.strictObject({
      appointmentId: objectIdSchema.optional(),
      serviceId: objectIdSchema.optional(),
    }),
    readOnly: true,
    execute: async (args, ctx) => {
      if (!args.appointmentId && !args.serviceId) {
        return {
          ok: false,
          errorCode: 'MISSING_INPUT',
          message: 'Please provide an appointmentId or serviceId.',
        };
      }
      if (args.appointmentId) {
        const appt = await getPatientAppointmentById(ctx.identity.patientId, args.appointmentId);
        const text = (appt.preparationInstructions || '').trim();
        return {
          ok: true,
          data: {
            available: text.length > 0,
            instructions: text || null,
            message: text.length > 0 ? undefined : 'No preparation instructions are stored for this appointment yet.',
          },
        };
      }
      const svc = await Service.findOne({ _id: args.serviceId, active: true })
        .select('name preparationInstructions clinicId')
        .lean();
      if (!svc) {
        return { ok: false, errorCode: 'NOT_FOUND', message: 'Service not found.' };
      }
      const clinic = await Clinic.findOne({ _id: svc.clinicId, verificationStatus: 'VERIFIED' })
        .select('_id')
        .lean();
      if (!clinic) {
        return { ok: false, errorCode: 'NOT_FOUND', message: 'Service clinic is not verified.' };
      }
      const text = (svc.preparationInstructions || '').trim();
      return {
        ok: true,
        data: {
          available: text.length > 0,
          serviceName: svc.name,
          instructions: text || null,
          message: text.length > 0 ? undefined : 'No clinic-approved preparation instructions are stored for this service yet.',
        },
      };
    },
  },
  {
    name: 'stage_appointment_confirmation',
    description:
      'Stage a BOOK, RESCHEDULE, or CANCEL action for explicit patient confirmation BEFORE mutating the database. Validates live availability and returns the exact readback summary.',
    parametersJson: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['BOOK', 'RESCHEDULE', 'CANCEL'] },
        clinicId: { type: 'string' },
        doctorId: { type: 'string' },
        serviceId: { type: 'string' },
        appointmentId: { type: 'string' },
        appointmentDate: { type: 'string', description: 'ISO UTC timestamp for BOOK/RESCHEDULE' },
        timezone: { type: 'string' },
        reason: { type: 'string' },
      },
      required: ['action'],
      additionalProperties: false,
    },
    schema: z.strictObject({
      action: z.enum(['BOOK', 'RESCHEDULE', 'CANCEL']),
      clinicId: objectIdSchema.optional(),
      doctorId: objectIdSchema.optional(),
      serviceId: objectIdSchema.optional(),
      appointmentId: objectIdSchema.optional(),
      appointmentDate: z.string().min(1).optional(),
      timezone: z.string().trim().min(1).max(64).optional(),
      reason: z.string().trim().max(500).optional(),
    }),
    readOnly: true,
    execute: async (args, ctx) => {
      if (args.action === 'BOOK') {
        const doctorId = args.doctorId ?? ctx.state.selectedDoctor?.id;
        const serviceId = args.serviceId ?? ctx.state.selectedService?.id;
        let clinicId = args.clinicId ?? ctx.state.selectedClinic?.id;
        if (!doctorId || !serviceId || !args.appointmentDate) {
          return {
            ok: false,
            errorCode: 'MISSING_INPUT',
            message: 'doctorId, serviceId, and appointmentDate are required to book.',
          };
        }
        const doctor = await Doctor.findOne({ _id: doctorId, active: true }).lean();
        if (!doctor) {
          return { ok: false, errorCode: 'NOT_FOUND', message: 'Selected active doctor was not found.' };
        }
        if (!clinicId) clinicId = doctor.clinicId.toString();
        if (doctor.clinicId.toString() !== clinicId) {
          return { ok: false, errorCode: 'CLINIC_MISMATCH', message: 'Doctor does not belong to the selected clinic.' };
        }
        const [clinic, service] = await Promise.all([
          Clinic.findOne({ _id: clinicId, verificationStatus: 'VERIFIED' }).lean(),
          Service.findOne({ _id: serviceId, clinicId, active: true }).lean(),
        ]);
        if (!clinic || !service) {
          return {
            ok: false,
            errorCode: 'NOT_FOUND',
            message: 'Selected verified clinic or active service was not found.',
          };
        }
        const tz = args.timezone && isValidTimeZone(args.timezone) ? args.timezone : 'UTC';
        const startDate = new Date(args.appointmentDate);
        if (Number.isNaN(startDate.getTime())) {
          return { ok: false, errorCode: 'INVALID_DATE', message: 'Invalid appointment date.' };
        }
        const endDate = new Date(startDate.getTime() + service.durationMinutes * 60_000);
        await assertSlotAvailableForDoctor({
          doctorId: doctor._id,
          clinicId: clinic._id,
          startDate,
          endDate,
        });

        const displayTime = new Intl.DateTimeFormat('en-US', {
          timeZone: tz,
          dateStyle: 'medium',
          timeStyle: 'short',
        }).format(startDate);
        const summary = `${service.name} with ${doctor.name} at ${clinic.name} on ${displayTime} (${tz})`;

        const pending = setPendingConfirmation(ctx.state, 'BOOK', summary, {
          action: 'BOOK',
          clinicId: clinic._id.toString(),
          clinicName: clinic.name,
          doctorId: doctor._id.toString(),
          doctorName: doctor.name,
          serviceId: service._id.toString(),
          serviceName: service.name,
          appointmentDate: startDate.toISOString(),
          timezone: tz,
          displayTime,
          reason: args.reason,
        });

        ctx.state.selectedClinic = toCompactClinic(clinic);
        ctx.state.selectedDoctor = toCompactDoctor(doctor);
        ctx.state.selectedService = toCompactService(service);

        return {
          ok: true,
          data: {
            staged: true,
            confirmationId: pending.id,
            readback: summary,
            note: 'Ask the patient to explicitly confirm before booking. Do NOT say it is booked yet.',
          },
        };
      }

      if (!args.appointmentId) {
        return {
          ok: false,
          errorCode: 'MISSING_INPUT',
          message: 'appointmentId is required to reschedule or cancel.',
        };
      }

      const appt = await Appointment.findOne({
        _id: args.appointmentId,
        patientId: ctx.identity.patientId,
      })
        .populate('clinicId', 'name')
        .populate('doctorId', 'name')
        .populate('serviceId', 'name');
      if (!appt) {
        return { ok: false, errorCode: 'NOT_FOUND', message: 'Appointment not found.' };
      }
      assertPatientCanModify(appt.status);

      const clinicName = (appt.clinicId as any)?.name ?? 'Clinic';
      const doctorName = (appt.doctorId as any)?.name ?? 'Doctor';
      const serviceName = (appt.serviceId as any)?.name ?? 'Service';

      if (args.action === 'CANCEL') {
        const displayTime = new Intl.DateTimeFormat('en-US', {
          timeZone: appt.timezone,
          dateStyle: 'medium',
          timeStyle: 'short',
        }).format(appt.appointmentDate);
        const summary = `Cancel ${serviceName} with ${doctorName} at ${clinicName} on ${displayTime} (${appt.timezone})`;
        const pending = setPendingConfirmation(ctx.state, 'CANCEL', summary, {
          action: 'CANCEL',
          appointmentId: appt._id.toString(),
          clinicName,
          doctorName,
          serviceName,
          appointmentDate: appt.appointmentDate.toISOString(),
          timezone: appt.timezone,
          reason: args.reason,
        });
        return {
          ok: true,
          data: {
            staged: true,
            confirmationId: pending.id,
            readback: summary,
            note: 'Ask the patient to explicitly confirm cancellation. Do NOT say it is cancelled yet.',
          },
        };
      }

      // RESCHEDULE
      if (!args.appointmentDate) {
        return {
          ok: false,
          errorCode: 'MISSING_INPUT',
          message: 'appointmentDate is required to reschedule.',
        };
      }
      const tz = args.timezone && isValidTimeZone(args.timezone) ? args.timezone : appt.timezone;
      const newStart = new Date(args.appointmentDate);
      if (Number.isNaN(newStart.getTime())) {
        return { ok: false, errorCode: 'INVALID_DATE', message: 'Invalid appointment date.' };
      }
      const newEnd = new Date(newStart.getTime() + appt.durationMinutes * 60_000);
      await assertSlotAvailableForDoctor({
        doctorId: appt.doctorId._id ?? appt.doctorId,
        clinicId: appt.clinicId._id ?? appt.clinicId,
        startDate: newStart,
        endDate: newEnd,
        excludeAppointmentId: appt._id.toString(),
      });
      const displayTime = new Intl.DateTimeFormat('en-US', {
        timeZone: tz,
        dateStyle: 'medium',
        timeStyle: 'short',
      }).format(newStart);
      const summary = `Reschedule ${serviceName} with ${doctorName} at ${clinicName} to ${displayTime} (${tz})`;
      const pending = setPendingConfirmation(ctx.state, 'RESCHEDULE', summary, {
        action: 'RESCHEDULE',
        appointmentId: appt._id.toString(),
        clinicName,
        doctorName,
        serviceName,
        appointmentDate: newStart.toISOString(),
        timezone: tz,
        displayTime,
        reason: args.reason,
      });
      return {
        ok: true,
        data: {
          staged: true,
          confirmationId: pending.id,
          readback: summary,
          note: 'Ask the patient to explicitly confirm rescheduling. Do NOT say it is rescheduled yet.',
        },
      };
    },
  },
  {
    name: 'create_appointment_request',
    description:
      'Execute a patient appointment request ONLY after explicit patient confirmation has been verified by the backend.',
    parametersJson: {
      type: 'object',
      properties: {
        clinicId: { type: 'string' },
        doctorId: { type: 'string' },
        serviceId: { type: 'string' },
        appointmentDate: { type: 'string' },
        timezone: { type: 'string' },
        reason: { type: 'string' },
      },
      required: ['clinicId', 'doctorId', 'serviceId', 'appointmentDate', 'timezone'],
      additionalProperties: false,
    },
    schema: z.strictObject({
      clinicId: objectIdSchema,
      doctorId: objectIdSchema,
      serviceId: objectIdSchema,
      appointmentDate: z.string().min(1),
      timezone: z.string().trim().min(1).max(64),
      reason: z.string().trim().max(500).optional(),
    }),
    readOnly: false,
    execute: async (args, ctx) => {
      const pending = getActivePendingConfirmation(ctx.state);
      if (
        !pending ||
        pending.action !== 'BOOK' ||
        pending.payload.action !== 'BOOK' ||
        ctx.state.confirmationVerifiedForId !== pending.id
      ) {
        return {
          ok: false,
          errorCode: 'CONFIRMATION_REQUIRED',
          message:
            'Explicit patient confirmation is required before submitting a booking. Use stage_appointment_confirmation first.',
        };
      }
      if (
        pending.payload.clinicId !== args.clinicId ||
        pending.payload.doctorId !== args.doctorId ||
        pending.payload.serviceId !== args.serviceId ||
        new Date(pending.payload.appointmentDate).getTime() !==
          new Date(args.appointmentDate).getTime()
      ) {
        return {
          ok: false,
          errorCode: 'CONFIRMATION_MISMATCH',
          message: 'Booking parameters do not match the confirmed appointment details.',
        };
      }

      const saved = await requestPatientAppointment(
        ctx.identity.userId,
        ctx.identity.patientId,
        {
          ...args,
          idempotencyKey: pending.idempotencyKey,
        },
        ctx.meta
      );
      // Verify persisted record directly from MongoDB before claiming success.
      const verified = await Appointment.findOne({
        _id: saved._id,
        patientId: ctx.identity.patientId,
      })
        .select('status confirmationStatus appointmentDate timezone')
        .lean();
      if (!verified) {
        return {
          ok: false,
          errorCode: 'VERIFICATION_FAILED',
          message: 'Appointment could not be verified after saving.',
        };
      }

      clearPendingConfirmation(ctx.state);
      return {
        ok: true,
        data: {
          appointment: toCompactAppointment(saved),
          verifiedStatus: verified.status,
          verifiedConfirmationStatus: verified.confirmationStatus,
        },
      };
    },
  },
  {
    name: 'reschedule_appointment',
    description:
      'Reschedule an existing appointment ONLY after explicit patient confirmation has been verified by the backend.',
    parametersJson: {
      type: 'object',
      properties: {
        appointmentId: { type: 'string' },
        appointmentDate: { type: 'string' },
        timezone: { type: 'string' },
        reason: { type: 'string' },
      },
      required: ['appointmentId', 'appointmentDate'],
      additionalProperties: false,
    },
    schema: z.strictObject({
      appointmentId: objectIdSchema,
      appointmentDate: z.string().min(1),
      timezone: z.string().trim().min(1).max(64).optional(),
      reason: z.string().trim().max(500).optional(),
    }),
    readOnly: false,
    execute: async (args, ctx) => {
      const pending = getActivePendingConfirmation(ctx.state);
      if (
        !pending ||
        pending.action !== 'RESCHEDULE' ||
        pending.payload.action !== 'RESCHEDULE' ||
        ctx.state.confirmationVerifiedForId !== pending.id
      ) {
        return {
          ok: false,
          errorCode: 'CONFIRMATION_REQUIRED',
          message: 'Explicit patient confirmation is required before rescheduling.',
        };
      }
      if (
        pending.payload.appointmentId !== args.appointmentId ||
        new Date(pending.payload.appointmentDate).getTime() !==
          new Date(args.appointmentDate).getTime()
      ) {
        return {
          ok: false,
          errorCode: 'CONFIRMATION_MISMATCH',
          message: 'Reschedule parameters do not match the confirmed details.',
        };
      }

      const saved = await reschedulePatientAppointment(
        ctx.identity.userId,
        ctx.identity.patientId,
        args.appointmentId,
        {
          appointmentDate: args.appointmentDate,
          timezone: args.timezone,
          reason: args.reason,
        },
        ctx.meta
      );
      const verified = await Appointment.findOne({
        _id: saved._id,
        patientId: ctx.identity.patientId,
      })
        .select('status confirmationStatus appointmentDate')
        .lean();
      if (!verified) {
        return {
          ok: false,
          errorCode: 'VERIFICATION_FAILED',
          message: 'Rescheduled appointment could not be verified.',
        };
      }
      clearPendingConfirmation(ctx.state);
      return {
        ok: true,
        data: {
          appointment: toCompactAppointment(saved),
          verifiedStatus: verified.status,
          verifiedConfirmationStatus: verified.confirmationStatus,
        },
      };
    },
  },
  {
    name: 'cancel_appointment',
    description:
      'Cancel an existing appointment ONLY after explicit patient confirmation has been verified by the backend.',
    parametersJson: {
      type: 'object',
      properties: {
        appointmentId: { type: 'string' },
        reason: { type: 'string' },
      },
      required: ['appointmentId'],
      additionalProperties: false,
    },
    schema: z.strictObject({
      appointmentId: objectIdSchema,
      reason: z.string().trim().max(500).optional(),
    }),
    readOnly: false,
    execute: async (args, ctx) => {
      const pending = getActivePendingConfirmation(ctx.state);
      if (
        !pending ||
        pending.action !== 'CANCEL' ||
        pending.payload.action !== 'CANCEL' ||
        ctx.state.confirmationVerifiedForId !== pending.id
      ) {
        return {
          ok: false,
          errorCode: 'CONFIRMATION_REQUIRED',
          message: 'Explicit patient confirmation is required before cancelling.',
        };
      }
      if (pending.payload.appointmentId !== args.appointmentId) {
        return {
          ok: false,
          errorCode: 'CONFIRMATION_MISMATCH',
          message: 'Appointment ID does not match the confirmed cancellation.',
        };
      }

      const saved = await cancelPatientAppointment(
        ctx.identity.userId,
        ctx.identity.patientId,
        args.appointmentId,
        args.reason,
        ctx.meta
      );
      const verified = await Appointment.findOne({
        _id: saved._id,
        patientId: ctx.identity.patientId,
      })
        .select('status')
        .lean();
      if (!verified || verified.status !== 'CANCELLED') {
        return {
          ok: false,
          errorCode: 'VERIFICATION_FAILED',
          message: 'Cancellation could not be verified.',
        };
      }
      clearPendingConfirmation(ctx.state);
      return { ok: true, data: { appointment: toCompactAppointment(saved) } };
    },
  },
  {
    name: 'create_human_escalation',
    description:
      'Create a real staff-facing escalation record when a patient needs human assistance, clinical guidance, or urgent follow-up.',
    parametersJson: {
      type: 'object',
      properties: {
        reasonCategory: { type: 'string', enum: [...ESCALATION_CATEGORIES] },
        urgency: { type: 'string', enum: [...ESCALATION_URGENCIES] },
        summary: {
          type: 'string',
          description: 'Brief non-diagnostic administrative summary (no sensitive details beyond what is necessary)',
        },
        clinicId: { type: 'string' },
      },
      required: ['reasonCategory', 'urgency', 'summary'],
      additionalProperties: false,
    },
    schema: z.strictObject({
      reasonCategory: z.enum(ESCALATION_CATEGORIES),
      urgency: z.enum(ESCALATION_URGENCIES),
      summary: z.string().trim().min(4).max(500),
      clinicId: objectIdSchema.optional(),
    }),
    readOnly: false,
    execute: async (args, ctx) => {
      let validClinicId: mongoose.Types.ObjectId | null = null;
      if (args.clinicId) {
        const clinic = await Clinic.findOne({ _id: args.clinicId, verificationStatus: 'VERIFIED' })
          .select('_id')
          .lean();
        validClinicId = clinic ? clinic._id : null;
      } else if (ctx.state.selectedClinic) {
        validClinicId = new mongoose.Types.ObjectId(ctx.state.selectedClinic.id);
      }

      const escalation = await Escalation.create({
        patientId: ctx.identity.patientId,
        clinicId: validClinicId,
        voiceSessionId: ctx.sessionId,
        reasonCategory: args.reasonCategory,
        urgency: args.urgency,
        summary: args.summary.trim(),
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
          reasonCategory: args.reasonCategory,
          urgency: args.urgency,
          clinicId: validClinicId?.toString() ?? null,
        },
      });

      ctx.state.workflowStep = 'ESCALATED';
      return {
        ok: true,
        data: {
          escalationId: escalation._id.toString(),
          status: escalation.status,
          urgency: escalation.urgency,
          note: 'Escalation record saved for clinic/admin staff review. Do NOT claim staff have already been notified in real time.',
        },
      };
    },
  },
];

const TOOL_MAP = new Map<string, RegisteredTool>(TOOL_LIST.map((t) => [t.name, t]));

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
        parameters: tool.parametersJson,
      },
    });
  }
  return defs;
}

export async function executeRegisteredTool(
  name: string,
  rawArgs: unknown,
  ctx: AgentContext,
  allowedToolNames?: string[]
): Promise<ToolResult> {
  try {
    verifyPatientContext(ctx);
  } catch (err) {
    await recordAuditLog({
      actorUserId: ctx.identity?.userId ?? null,
      actorRole: ctx.role,
      action: 'TOOL_ACCESS_DENIED',
      resourceType: 'TOOL',
      resourceId: name,
      ipAddress: ctx.meta.ipAddress,
      userAgent: ctx.meta.userAgent,
    });
    return {
      ok: false,
      errorCode: 'FORBIDDEN',
      message: err instanceof Error ? err.message : 'Forbidden',
    };
  }

  const tool = TOOL_MAP.get(name);
  if (!tool) {
    return { ok: false, errorCode: 'UNKNOWN_TOOL', message: `Tool "${name}" is not registered.` };
  }

  if (allowedToolNames && !allowedToolNames.includes(name)) {
    await recordAuditLog({
      actorUserId: ctx.identity.userId,
      actorRole: ctx.role,
      action: 'TOOL_ACCESS_DENIED',
      resourceType: 'TOOL',
      resourceId: name,
      ipAddress: ctx.meta.ipAddress,
      userAgent: ctx.meta.userAgent,
      metadata: { reason: 'NOT_ALLOWED_FOR_AGENT' },
    });
    return {
      ok: false,
      errorCode: 'TOOL_NOT_ALLOWED',
      message: `Tool "${name}" is not permitted for this workflow.`,
    };
  }

  const parsed = tool.schema.safeParse(rawArgs ?? {});
  if (!parsed.success) {
    const detail = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    return {
      ok: false,
      errorCode: 'INVALID_INPUT',
      message: `Invalid tool input: ${detail}`,
    };
  }

  // Safe bounded retry: retry at most once ONLY for read-only idempotent queries.
  const maxAttempts = tool.readOnly ? 2 : 1;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await withTimeout(tool.execute(parsed.data, ctx), ctx.signal);
    } catch (err) {
      if (err instanceof AppError) {
        if (err.code === 'ABORTED') {
          return { ok: false, errorCode: 'ABORTED', message: 'Operation cancelled.' };
        }
        if (err.code === 'TOOL_TIMEOUT' && attempt < maxAttempts) {
          continue;
        }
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
