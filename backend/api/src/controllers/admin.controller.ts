import type { Request, Response } from 'express';
import {
  createAdminClinic,
  getAdminClinicById,
  getAdminDashboardOverview,
  listAdminAuditLogs,
  listAdminClinics,
  listAdminEscalations,
  listAdminUsers,
  provisionClinicStaffUser,
  updateAdminClinic,
  updateAdminEscalationStatus,
  updateAdminUserStatus,
  updateClinicStaffAssignment,
} from '../services/admin.service';
import { asyncHandler } from '../utils/asyncHandler';

function meta(req: Request) {
  return { ipAddress: req.ip ?? null, userAgent: req.get('user-agent') ?? null };
}

export const overview = asyncHandler(async (_req: Request, res: Response) => {
  const data = await getAdminDashboardOverview();
  res.status(200).json({ success: true, data });
});

export const getClinics = asyncHandler(async (req: Request, res: Response) => {
  const data = await listAdminClinics(req.query as Record<string, unknown>);
  res.status(200).json({ success: true, data });
});

export const getClinic = asyncHandler(async (req: Request, res: Response) => {
  const data = await getAdminClinicById(req.params.clinicId);
  res.status(200).json({ success: true, data });
});

export const postClinic = asyncHandler(async (req: Request, res: Response) => {
  const clinic = await createAdminClinic(req.user!.id, req.body, meta(req));
  res.status(201).json({ success: true, data: { clinic } });
});

export const patchClinic = asyncHandler(async (req: Request, res: Response) => {
  const clinic = await updateAdminClinic(req.user!.id, req.params.clinicId, req.body, meta(req));
  res.status(200).json({ success: true, data: { clinic } });
});

export const getUsers = asyncHandler(async (req: Request, res: Response) => {
  const data = await listAdminUsers(req.query as Record<string, unknown>);
  res.status(200).json({ success: true, data });
});

export const postClinicStaff = asyncHandler(async (req: Request, res: Response) => {
  const user = await provisionClinicStaffUser(req.user!.id, req.body, meta(req));
  res.status(201).json({ success: true, data: { user } });
});

export const patchUserStatus = asyncHandler(async (req: Request, res: Response) => {
  const user = await updateAdminUserStatus(
    req.user!.id,
    req.params.userId,
    req.body.status,
    meta(req)
  );
  res.status(200).json({ success: true, data: { user } });
});

export const patchUserClinic = asyncHandler(async (req: Request, res: Response) => {
  const user = await updateClinicStaffAssignment(
    req.user!.id,
    req.params.userId,
    req.body.clinicId,
    meta(req)
  );
  res.status(200).json({ success: true, data: { user } });
});

export const getAuditLogs = asyncHandler(async (req: Request, res: Response) => {
  const data = await listAdminAuditLogs(req.query as Record<string, unknown>);
  res.status(200).json({ success: true, data });
});

export const getEscalations = asyncHandler(async (req: Request, res: Response) => {
  const data = await listAdminEscalations(req.query as Record<string, unknown>);
  res.status(200).json({ success: true, data });
});

export const patchEscalation = asyncHandler(async (req: Request, res: Response) => {
  const escalation = await updateAdminEscalationStatus(
    req.user!.id,
    req.params.escalationId,
    req.body.status,
    meta(req)
  );
  res.status(200).json({ success: true, data: { escalation } });
});
