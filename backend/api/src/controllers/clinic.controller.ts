import type { Request, Response } from 'express';
import { AppError } from '../middleware/errorHandler';
import {
  createClinicAvailability,
  createClinicDoctor,
  createClinicService,
  deleteClinicAvailability,
  getClinicAppointmentById,
  getClinicDashboardOverview,
  listClinicAppointments,
  listClinicAvailability,
  listClinicDoctors,
  listClinicEscalations,
  listClinicPatients,
  listClinicServices,
  rescheduleClinicAppointment,
  updateClinicAppointmentStatus,
  updateClinicAvailability,
  updateClinicDoctor,
  updateClinicEscalationStatus,
  updateClinicService,
} from '../services/clinic.service';
import { getClinicOverview } from '../services/resource.service';
import { asyncHandler } from '../utils/asyncHandler';

function meta(req: Request) {
  return { ipAddress: req.ip ?? null, userAgent: req.get('user-agent') ?? null };
}

function requireClinicId(req: Request): string {
  if (!req.user?.clinicId) {
    throw new AppError(
      403,
      'Your account is not yet assigned to an authorized clinic',
      'CLINIC_NOT_ASSIGNED'
    );
  }
  return req.user.clinicId;
}

export const getMyClinicOverview = asyncHandler(async (req: Request, res: Response) => {
  const overview = await getClinicDashboardOverview(requireClinicId(req));
  res.status(200).json({ success: true, data: overview });
});

export const getClinicOverviewById = asyncHandler(async (req: Request, res: Response) => {
  const overview = await getClinicOverview(req.params.clinicId);
  res.status(200).json({ success: true, data: overview });
});

// Doctors
export const getDoctors = asyncHandler(async (req: Request, res: Response) => {
  const data = await listClinicDoctors(requireClinicId(req), req.query as Record<string, unknown>);
  res.status(200).json({ success: true, data });
});

export const postDoctor = asyncHandler(async (req: Request, res: Response) => {
  const doctor = await createClinicDoctor(req.user!.id, requireClinicId(req), req.body, meta(req));
  res.status(201).json({ success: true, data: { doctor } });
});

export const patchDoctor = asyncHandler(async (req: Request, res: Response) => {
  const doctor = await updateClinicDoctor(
    req.user!.id,
    requireClinicId(req),
    req.params.doctorId,
    req.body,
    meta(req)
  );
  res.status(200).json({ success: true, data: { doctor } });
});

// Services
export const getServices = asyncHandler(async (req: Request, res: Response) => {
  const data = await listClinicServices(requireClinicId(req), req.query as Record<string, unknown>);
  res.status(200).json({ success: true, data });
});

export const postService = asyncHandler(async (req: Request, res: Response) => {
  const service = await createClinicService(
    req.user!.id,
    requireClinicId(req),
    req.body,
    meta(req)
  );
  res.status(201).json({ success: true, data: { service } });
});

export const patchService = asyncHandler(async (req: Request, res: Response) => {
  const service = await updateClinicService(
    req.user!.id,
    requireClinicId(req),
    req.params.serviceId,
    req.body,
    meta(req)
  );
  res.status(200).json({ success: true, data: { service } });
});

// Availability
export const getAvailability = asyncHandler(async (req: Request, res: Response) => {
  const doctorId = typeof req.query.doctorId === 'string' ? req.query.doctorId : undefined;
  const items = await listClinicAvailability(requireClinicId(req), doctorId);
  res.status(200).json({ success: true, data: { items } });
});

export const postAvailability = asyncHandler(async (req: Request, res: Response) => {
  const availability = await createClinicAvailability(
    req.user!.id,
    requireClinicId(req),
    req.body,
    meta(req)
  );
  res.status(201).json({ success: true, data: { availability } });
});

export const patchAvailability = asyncHandler(async (req: Request, res: Response) => {
  const availability = await updateClinicAvailability(
    req.user!.id,
    requireClinicId(req),
    req.params.availabilityId,
    req.body,
    meta(req)
  );
  res.status(200).json({ success: true, data: { availability } });
});

export const removeAvailability = asyncHandler(async (req: Request, res: Response) => {
  await deleteClinicAvailability(
    req.user!.id,
    requireClinicId(req),
    req.params.availabilityId,
    meta(req)
  );
  res.status(200).json({ success: true, data: { message: 'Availability removed' } });
});

// Appointments
export const getAppointments = asyncHandler(async (req: Request, res: Response) => {
  const data = await listClinicAppointments(
    requireClinicId(req),
    req.query as Record<string, unknown>
  );
  res.status(200).json({ success: true, data });
});

export const getAppointment = asyncHandler(async (req: Request, res: Response) => {
  const data = await getClinicAppointmentById(requireClinicId(req), req.params.appointmentId);
  res.status(200).json({ success: true, data });
});

export const patchAppointmentStatus = asyncHandler(async (req: Request, res: Response) => {
  const data = await updateClinicAppointmentStatus(
    req.user!.id,
    requireClinicId(req),
    req.params.appointmentId,
    req.body,
    meta(req)
  );
  res.status(200).json({ success: true, data });
});

export const patchAppointmentReschedule = asyncHandler(async (req: Request, res: Response) => {
  const data = await rescheduleClinicAppointment(
    req.user!.id,
    requireClinicId(req),
    req.params.appointmentId,
    req.body,
    meta(req)
  );
  res.status(200).json({ success: true, data });
});

// Patients
export const getPatients = asyncHandler(async (req: Request, res: Response) => {
  const data = await listClinicPatients(
    requireClinicId(req),
    req.query as Record<string, unknown>
  );
  res.status(200).json({ success: true, data });
});

export const getEscalations = asyncHandler(async (req: Request, res: Response) => {
  const data = await listClinicEscalations(
    requireClinicId(req),
    req.query as Record<string, unknown>
  );
  res.status(200).json({ success: true, data });
});

export const patchEscalation = asyncHandler(async (req: Request, res: Response) => {
  const escalation = await updateClinicEscalationStatus(
    req.user!.id,
    requireClinicId(req),
    req.params.escalationId,
    req.body.status,
    meta(req)
  );
  res.status(200).json({ success: true, data: { escalation } });
});
