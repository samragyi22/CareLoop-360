import mongoose from 'mongoose';
import { AppError } from '../middleware/errorHandler';
import {
  ACTIVE_APPOINTMENT_STATUSES,
  Appointment,
  APPOINTMENT_STATUSES,
  type AppointmentStatus,
} from '../models/Appointment';
import { Clinic } from '../models/Clinic';
import {
  Consent,
  type CommunicationChannel,
  type ConsentPurpose,
  type ConsentStatus,
} from '../models/Consent';
import { Doctor } from '../models/Doctor';
import { Patient } from '../models/Patient';
import { Service } from '../models/Service';
import { User } from '../models/User';
import {
  assertPatientCanModify,
  assertSlotAvailableForDoctor,
  buildPaginationMeta,
  isValidTimeZone,
  parsePagination,
} from '../utils/schedule';
import {
  acquireSlotLocks,
  attachAppointmentToLocks,
  releaseAppointmentLocks,
  releaseReservationLocks,
  reserveRescheduleSlotLocks,
} from '../utils/slotLock';
import { recordAuditLog, type AuditEvent } from './audit.service';

type RequestMeta = Pick<AuditEvent, 'ipAddress' | 'userAgent'>;

export async function getPatientDashboardOverview(patientId: string) {
  const now = new Date();
  const [patient, upcomingAppointments, pendingCount, confirmedCount, consentCount] =
    await Promise.all([
      Patient.findById(patientId)
        .populate('userId', 'name email phone role status')
        .lean(),
      Appointment.find({
        patientId,
        appointmentDate: { $gte: now },
        status: { $in: ACTIVE_APPOINTMENT_STATUSES },
      })
        .populate('clinicId', 'name address contactDetails verificationStatus')
        .populate('doctorId', 'name specialty')
        .populate('serviceId', 'name durationMinutes specialty')
        .sort({ appointmentDate: 1 })
        .limit(5)
        .lean(),
      Appointment.countDocuments({
        patientId,
        status: { $in: ['REQUESTED', 'PENDING'] },
      }),
      Appointment.countDocuments({
        patientId,
        status: 'CONFIRMED',
        appointmentDate: { $gte: now },
      }),
      Consent.countDocuments({ patientId, status: 'GRANTED' }),
    ]);

  if (!patient) {
    throw new AppError(404, 'Patient record not found', 'NOT_FOUND');
  }

  const recentAppointments = await Appointment.find({ patientId })
    .populate('clinicId', 'name')
    .populate('doctorId', 'name specialty')
    .populate('serviceId', 'name durationMinutes')
    .sort({ updatedAt: -1 })
    .limit(5)
    .lean();

  return {
    patient,
    stats: {
      upcomingCount: upcomingAppointments.length,
      pendingRequests: pendingCount,
      confirmedUpcoming: confirmedCount,
      grantedConsents: consentCount,
    },
    upcomingAppointments,
    recentAppointments,
  };
}

export async function updatePatientProfile(
  userId: string,
  patientId: string,
  input: {
    name?: string;
    phone?: string | null;
    preferredLanguage?: string;
    timezone?: string;
    communicationPreferences?: {
      voiceCalls?: boolean;
      sms?: boolean;
      email?: boolean;
      preferredCallWindow?: { start: string; end: string } | null;
    };
  },
  meta: RequestMeta
) {
  if (input.timezone && !isValidTimeZone(input.timezone)) {
    throw new AppError(400, 'Invalid IANA timezone identifier', 'INVALID_TIMEZONE');
  }

  if (input.name !== undefined || input.phone !== undefined) {
    const userUpdates: Record<string, unknown> = {};
    if (input.name !== undefined) userUpdates.name = input.name.trim();
    if (input.phone !== undefined) userUpdates.phone = input.phone ? input.phone.trim() : null;
    await User.findByIdAndUpdate(userId, { $set: userUpdates }, { runValidators: true });
  }

  const patient = await Patient.findById(patientId);
  if (!patient) {
    throw new AppError(404, 'Patient record not found', 'NOT_FOUND');
  }

  if (input.preferredLanguage !== undefined) {
    patient.preferredLanguage = input.preferredLanguage.trim();
  }
  if (input.timezone !== undefined) {
    patient.timezone = input.timezone.trim();
  }
  if (input.communicationPreferences) {
    const cp = input.communicationPreferences;
    if (cp.voiceCalls !== undefined) patient.communicationPreferences.voiceCalls = cp.voiceCalls;
    if (cp.sms !== undefined) patient.communicationPreferences.sms = cp.sms;
    if (cp.email !== undefined) patient.communicationPreferences.email = cp.email;
    if (cp.preferredCallWindow === null) {
      patient.communicationPreferences.preferredCallWindow = undefined;
    } else if (cp.preferredCallWindow) {
      patient.communicationPreferences.preferredCallWindow = cp.preferredCallWindow;
    }
  }

  await patient.save();

  await recordAuditLog({
    actorUserId: userId,
    actorRole: 'PATIENT',
    action: 'PATIENT_PROFILE_UPDATED',
    resourceType: 'PATIENT',
    resourceId: patientId,
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
  });

  return Patient.findById(patientId)
    .populate('userId', 'name email phone role status')
    .lean();
}

export async function listPatientConsents(patientId: string) {
  return Consent.find({ patientId })
    .sort({ consentPurpose: 1, communicationChannel: 1 })
    .lean();
}

export async function upsertPatientConsent(
  userId: string,
  patientId: string,
  input: {
    consentPurpose: ConsentPurpose;
    communicationChannel: CommunicationChannel;
    status: ConsentStatus;
  },
  meta: RequestMeta
) {
  const existing = await Consent.findOne({
    patientId,
    consentPurpose: input.consentPurpose,
    communicationChannel: input.communicationChannel,
  });

  const now = new Date();
  let consent;
  if (existing) {
    existing.status = input.status;
    if (input.status === 'GRANTED') {
      existing.grantedAt = now;
      existing.revokedAt = null;
    } else if (input.status === 'REVOKED') {
      existing.revokedAt = now;
    }
    consent = await existing.save();
  } else {
    consent = await Consent.create({
      patientId,
      consentPurpose: input.consentPurpose,
      communicationChannel: input.communicationChannel,
      status: input.status,
      grantedAt: input.status === 'GRANTED' ? now : null,
      revokedAt: input.status === 'REVOKED' ? now : null,
    });
  }

  await recordAuditLog({
    actorUserId: userId,
    actorRole: 'PATIENT',
    action: 'CONSENT_UPDATED',
    resourceType: 'CONSENT',
    resourceId: consent._id.toString(),
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
    metadata: {
      consentPurpose: input.consentPurpose,
      communicationChannel: input.communicationChannel,
      status: input.status,
    },
  });

  return consent.toObject();
}

export async function listPatientAppointments(
  patientId: string,
  query: Record<string, unknown>
) {
  const params = parsePagination(query);
  const filter: Record<string, unknown> = { patientId };
  const now = new Date();

  const scope = typeof query.scope === 'string' ? query.scope : 'all';
  if (scope === 'upcoming') {
    filter.appointmentDate = { $gte: now };
    filter.status = { $in: ACTIVE_APPOINTMENT_STATUSES };
  } else if (scope === 'history') {
    filter.$or = [
      { appointmentDate: { $lt: now } },
      { status: { $in: ['CANCELLED', 'REJECTED', 'COMPLETED', 'NO_SHOW'] } },
    ];
  }

  const statusParam = typeof query.status === 'string' ? query.status : '';
  if (statusParam && APPOINTMENT_STATUSES.includes(statusParam as AppointmentStatus)) {
    filter.status = statusParam;
  }

  const sortOrder = scope === 'upcoming' ? 1 : -1;
  const [items, total] = await Promise.all([
    Appointment.find(filter)
      .populate('clinicId', 'name address contactDetails verificationStatus')
      .populate('doctorId', 'name specialty')
      .populate('serviceId', 'name durationMinutes specialty')
      .sort({ appointmentDate: sortOrder })
      .skip(params.skip)
      .limit(params.limit)
      .lean(),
    Appointment.countDocuments(filter),
  ]);

  return { items, pagination: buildPaginationMeta(total, params) };
}

export async function getPatientAppointmentById(patientId: string, appointmentId: string) {
  if (!mongoose.Types.ObjectId.isValid(appointmentId)) {
    throw new AppError(400, 'Invalid appointment identifier', 'INVALID_ID');
  }
  const appt = await Appointment.findOne({ _id: appointmentId, patientId })
    .populate('clinicId', 'name address contactDetails verificationStatus')
    .populate('doctorId', 'name specialty')
    .populate('serviceId', 'name description durationMinutes specialty preparationInstructions')
    .lean();
  if (!appt) {
    throw new AppError(404, 'Appointment not found', 'NOT_FOUND');
  }
  return appt;
}

export async function requestPatientAppointment(
  userId: string,
  patientId: string,
  input: {
    clinicId: string;
    doctorId: string;
    serviceId: string;
    appointmentDate: string;
    timezone: string;
    reason?: string;
    idempotencyKey?: string;
  },
  meta: RequestMeta
) {
  if (!isValidTimeZone(input.timezone)) {
    throw new AppError(400, 'Invalid IANA timezone identifier', 'INVALID_TIMEZONE');
  }

  // Idempotency: return existing booking if this exact confirmed booking call was retried.
  if (input.idempotencyKey) {
    const existing = await Appointment.findOne({
      idempotencyKey: input.idempotencyKey,
      patientId,
    })
      .select('_id')
      .lean();
    if (existing) {
      return getPatientAppointmentById(patientId, existing._id.toString());
    }
  }

  const [clinic, doctor, service] = await Promise.all([
    Clinic.findOne({ _id: input.clinicId, verificationStatus: 'VERIFIED' }).lean(),
    Doctor.findOne({ _id: input.doctorId, clinicId: input.clinicId, active: true }).lean(),
    Service.findOne({ _id: input.serviceId, clinicId: input.clinicId, active: true }).lean(),
  ]);

  if (!clinic) {
    throw new AppError(404, 'Verified clinic not found', 'NOT_FOUND');
  }
  if (!doctor) {
    throw new AppError(404, 'Active doctor not found in the selected clinic', 'NOT_FOUND');
  }
  if (!service) {
    throw new AppError(404, 'Active service not found in the selected clinic', 'NOT_FOUND');
  }

  const startDate = new Date(input.appointmentDate);
  if (Number.isNaN(startDate.getTime())) {
    throw new AppError(400, 'Invalid appointment date', 'INVALID_DATE');
  }
  const endDate = new Date(startDate.getTime() + service.durationMinutes * 60_000);

  await assertSlotAvailableForDoctor({
    doctorId: doctor._id,
    clinicId: clinic._id,
    startDate,
    endDate,
  });

  // Atomically reserve every 5-minute bucket covering [startDate, endDate) so concurrent
  // bookings with DIFFERENT start timestamps or durations cannot both succeed.
  const { reservationId } = await acquireSlotLocks(doctor._id, startDate, endDate);

  let appointment;
  try {
    appointment = await Appointment.create({
      patientId,
      clinicId: clinic._id,
      doctorId: doctor._id,
      serviceId: service._id,
      appointmentDate: startDate,
      endDate,
      durationMinutes: service.durationMinutes,
      timezone: input.timezone.trim(),
      status: 'REQUESTED',
      confirmationStatus: 'UNCONFIRMED',
      externalProviderBookingId: null,
      idempotencyKey: input.idempotencyKey ?? null,
      reason: input.reason?.trim() ?? '',
      preparationInstructions: service.preparationInstructions ?? '',
    });
    await attachAppointmentToLocks(reservationId, appointment._id);
  } catch (err) {
    await releaseReservationLocks(reservationId);
    const mongoErr = err as { code?: number; keyPattern?: Record<string, unknown> };
    if (mongoErr?.code === 11000) {
      if (input.idempotencyKey && mongoErr.keyPattern?.idempotencyKey) {
        const existing = await Appointment.findOne({
          idempotencyKey: input.idempotencyKey,
          patientId,
        })
          .select('_id')
          .lean();
        if (existing) {
          return getPatientAppointmentById(patientId, existing._id.toString());
        }
      }
      throw new AppError(
        409,
        'The selected time slot was just booked and is no longer available',
        'SLOT_CONFLICT'
      );
    }
    throw err;
  }

  await recordAuditLog({
    actorUserId: userId,
    actorRole: 'PATIENT',
    action: 'APPOINTMENT_REQUESTED',
    resourceType: 'APPOINTMENT',
    resourceId: appointment._id.toString(),
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
    metadata: { clinicId: clinic._id.toString(), doctorId: doctor._id.toString() },
  });

  return getPatientAppointmentById(patientId, appointment._id.toString());
}

export async function reschedulePatientAppointment(
  userId: string,
  patientId: string,
  appointmentId: string,
  input: { appointmentDate: string; timezone?: string; reason?: string },
  meta: RequestMeta
) {
  if (!mongoose.Types.ObjectId.isValid(appointmentId)) {
    throw new AppError(400, 'Invalid appointment identifier', 'INVALID_ID');
  }

  const appointment = await Appointment.findOne({ _id: appointmentId, patientId });
  if (!appointment) {
    throw new AppError(404, 'Appointment not found', 'NOT_FOUND');
  }

  assertPatientCanModify(appointment.status);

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
    appointment.confirmationStatus = 'UNCONFIRMED';
    appointment.statusReason = input.reason?.trim() ?? 'Rescheduled by patient';
    await appointment.save();
    await lockTx.commit();
  } catch (err) {
    await lockTx.rollback();
    throw err;
  }

  await recordAuditLog({
    actorUserId: userId,
    actorRole: 'PATIENT',
    action: 'APPOINTMENT_RESCHEDULED',
    resourceType: 'APPOINTMENT',
    resourceId: appointment._id.toString(),
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
  });

  return getPatientAppointmentById(patientId, appointment._id.toString());
}

export async function cancelPatientAppointment(
  userId: string,
  patientId: string,
  appointmentId: string,
  reason: string | undefined,
  meta: RequestMeta
) {
  if (!mongoose.Types.ObjectId.isValid(appointmentId)) {
    throw new AppError(400, 'Invalid appointment identifier', 'INVALID_ID');
  }

  const appointment = await Appointment.findOne({ _id: appointmentId, patientId });
  if (!appointment) {
    throw new AppError(404, 'Appointment not found', 'NOT_FOUND');
  }

  assertPatientCanModify(appointment.status);

  appointment.status = 'CANCELLED';
  appointment.confirmationStatus = 'UNCONFIRMED';
  appointment.statusReason = reason?.trim() ?? 'Cancelled by patient';
  await appointment.save();
  await releaseAppointmentLocks(appointment._id);

  await recordAuditLog({
    actorUserId: userId,
    actorRole: 'PATIENT',
    action: 'APPOINTMENT_CANCELLED',
    resourceType: 'APPOINTMENT',
    resourceId: appointment._id.toString(),
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
  });

  return getPatientAppointmentById(patientId, appointment._id.toString());
}
