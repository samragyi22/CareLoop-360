import type { Request, Response } from 'express';
import { AppError } from '../middleware/errorHandler';
import {
  getDoctorAvailableSlots,
  listPublicClinicDoctors,
  listPublicClinicServices,
  listVerifiedClinics,
} from '../services/catalog.service';
import { asyncHandler } from '../utils/asyncHandler';

export const getClinics = asyncHandler(async (req: Request, res: Response) => {
  const data = await listVerifiedClinics(req.query as Record<string, unknown>);
  res.status(200).json({ success: true, data });
});

export const getClinicDoctors = asyncHandler(async (req: Request, res: Response) => {
  const items = await listPublicClinicDoctors(req.params.clinicId);
  res.status(200).json({ success: true, data: { items } });
});

export const getClinicServices = asyncHandler(async (req: Request, res: Response) => {
  const items = await listPublicClinicServices(req.params.clinicId);
  res.status(200).json({ success: true, data: { items } });
});

export const getDoctorSlots = asyncHandler(async (req: Request, res: Response) => {
  const dateStr = typeof req.query.date === 'string' ? req.query.date : '';
  const serviceId = typeof req.query.serviceId === 'string' ? req.query.serviceId : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    throw new AppError(400, 'Query parameter date must be YYYY-MM-DD', 'VALIDATION_ERROR');
  }
  if (!serviceId) {
    throw new AppError(400, 'Query parameter serviceId is required', 'VALIDATION_ERROR');
  }
  const data = await getDoctorAvailableSlots({
    doctorId: req.params.doctorId,
    serviceId,
    dateStr,
  });
  res.status(200).json({ success: true, data });
});
