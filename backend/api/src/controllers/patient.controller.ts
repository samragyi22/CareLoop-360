import type { Request, Response } from 'express';
import { AppError } from '../middleware/errorHandler';
import {
  cancelPatientAppointment,
  getPatientAppointmentById,
  getPatientDashboardOverview,
  listPatientAppointments,
  listPatientConsents,
  requestPatientAppointment,
  reschedulePatientAppointment,
  updatePatientProfile,
  upsertPatientConsent,
} from '../services/patient.service';
import { getPatientProfileById } from '../services/resource.service';
import { asyncHandler } from '../utils/asyncHandler';

function meta(req: Request) {
  return { ipAddress: req.ip ?? null, userAgent: req.get('user-agent') ?? null };
}

function requirePatientId(req: Request): string {
  if (!req.user?.patientId) {
    throw new AppError(404, 'Patient profile not found for this account', 'NOT_FOUND');
  }
  return req.user.patientId;
}

export const getMyProfile = asyncHandler(async (req: Request, res: Response) => {
  const data = await getPatientDashboardOverview(requirePatientId(req));
  res.status(200).json({ success: true, data });
});

export const patchMyProfile = asyncHandler(async (req: Request, res: Response) => {
  const patient = await updatePatientProfile(
    req.user!.id,
    requirePatientId(req),
    req.body,
    meta(req)
  );
  res.status(200).json({ success: true, data: { patient } });
});

export const getMyAppointments = asyncHandler(async (req: Request, res: Response) => {
  const data = await listPatientAppointments(
    requirePatientId(req),
    req.query as Record<string, unknown>
  );
  res.status(200).json({ success: true, data });
});

export const getMyAppointment = asyncHandler(async (req: Request, res: Response) => {
  const appointment = await getPatientAppointmentById(
    requirePatientId(req),
    req.params.appointmentId
  );
  res.status(200).json({ success: true, data: { appointment } });
});

export const createMyAppointment = asyncHandler(async (req: Request, res: Response) => {
  const appointment = await requestPatientAppointment(
    req.user!.id,
    requirePatientId(req),
    req.body,
    meta(req)
  );
  res.status(201).json({ success: true, data: { appointment } });
});

export const rescheduleMyAppointment = asyncHandler(async (req: Request, res: Response) => {
  const appointment = await reschedulePatientAppointment(
    req.user!.id,
    requirePatientId(req),
    req.params.appointmentId,
    req.body,
    meta(req)
  );
  res.status(200).json({ success: true, data: { appointment } });
});

export const cancelMyAppointment = asyncHandler(async (req: Request, res: Response) => {
  const appointment = await cancelPatientAppointment(
    req.user!.id,
    requirePatientId(req),
    req.params.appointmentId,
    req.body?.reason,
    meta(req)
  );
  res.status(200).json({ success: true, data: { appointment } });
});

export const getMyConsents = asyncHandler(async (req: Request, res: Response) => {
  const consents = await listPatientConsents(requirePatientId(req));
  res.status(200).json({ success: true, data: { consents } });
});

export const putMyConsent = asyncHandler(async (req: Request, res: Response) => {
  const consent = await upsertPatientConsent(
    req.user!.id,
    requirePatientId(req),
    req.body,
    meta(req)
  );
  res.status(200).json({ success: true, data: { consent } });
});

export const getPatientProfile = asyncHandler(async (req: Request, res: Response) => {
  const patient = await getPatientProfileById(req.params.patientId);
  res.status(200).json({ success: true, data: { patient } });
});
