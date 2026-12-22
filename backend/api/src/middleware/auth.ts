import type { NextFunction, Request, Response } from 'express';
import mongoose from 'mongoose';
import { Patient } from '../models/Patient';
import { User, type UserRole } from '../models/User';
import { recordAuditLog } from '../services/audit.service';
import { verifyAccessToken } from '../utils/tokens';
import { AppError } from './errorHandler';

export async function authenticate(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new AppError(401, 'Authentication required', 'UNAUTHORIZED');
    }

    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) {
      throw new AppError(401, 'Authentication required', 'UNAUTHORIZED');
    }

    let payload;
    try {
      payload = verifyAccessToken(token);
    } catch {
      throw new AppError(401, 'Invalid or expired access token', 'INVALID_TOKEN');
    }

    if (!mongoose.Types.ObjectId.isValid(payload.sub)) {
      throw new AppError(401, 'Invalid access token subject', 'INVALID_TOKEN');
    }

    const user = await User.findById(payload.sub).select('name email role status clinicId').lean();
    if (!user) {
      throw new AppError(401, 'Account not found', 'UNAUTHORIZED');
    }

    if (user.status !== 'ACTIVE') {
      throw new AppError(403, 'Account is not active', 'ACCOUNT_INACTIVE');
    }

    let patientId: string | null = null;
    if (user.role === 'PATIENT') {
      const patient = await Patient.findOne({ userId: user._id }).select('_id').lean();
      patientId = patient ? patient._id.toString() : null;
    }

    req.user = {
      id: user._id.toString(),
      email: user.email,
      name: user.name,
      role: user.role,
      clinicId: user.clinicId ? user.clinicId.toString() : null,
      patientId,
    };

    next();
  } catch (err) {
    next(err);
  }
}

export function authorizeRoles(...allowedRoles: UserRole[]) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    if (!req.user) {
      next(new AppError(401, 'Authentication required', 'UNAUTHORIZED'));
      return;
    }

    if (!allowedRoles.includes(req.user.role)) {
      await recordAuditLog({
        actorUserId: req.user.id,
        actorRole: req.user.role,
        action: 'ACCESS_DENIED',
        resourceType: 'ROUTE',
        resourceId: `${req.method} ${req.originalUrl}`,
        ipAddress: req.ip ?? null,
        userAgent: req.get('user-agent') ?? null,
        metadata: { reason: 'INSUFFICIENT_ROLE', requiredRoles: allowedRoles },
      });
      next(new AppError(403, 'You do not have permission to access this resource', 'FORBIDDEN'));
      return;
    }

    next();
  };
}

export async function authorizePatientSelf(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  if (!req.user) {
    next(new AppError(401, 'Authentication required', 'UNAUTHORIZED'));
    return;
  }

  if (req.user.role === 'ADMIN') {
    next();
    return;
  }

  const targetPatientId = req.params.patientId;
  if (!targetPatientId || !mongoose.Types.ObjectId.isValid(targetPatientId)) {
    next(new AppError(400, 'Invalid patient identifier', 'INVALID_ID'));
    return;
  }

  if (req.user.role !== 'PATIENT' || req.user.patientId !== targetPatientId) {
    await recordAuditLog({
      actorUserId: req.user.id,
      actorRole: req.user.role,
      action: 'ACCESS_DENIED',
      resourceType: 'PATIENT',
      resourceId: targetPatientId,
      ipAddress: req.ip ?? null,
      userAgent: req.get('user-agent') ?? null,
      metadata: { reason: 'PATIENT_ISOLATION_VIOLATION' },
    });
    next(new AppError(403, 'You may only access your own patient records', 'FORBIDDEN'));
    return;
  }

  next();
}

export async function authorizeClinicScope(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  if (!req.user) {
    next(new AppError(401, 'Authentication required', 'UNAUTHORIZED'));
    return;
  }

  if (req.user.role === 'ADMIN') {
    next();
    return;
  }

  const targetClinicId = req.params.clinicId;
  if (!targetClinicId || !mongoose.Types.ObjectId.isValid(targetClinicId)) {
    next(new AppError(400, 'Invalid clinic identifier', 'INVALID_ID'));
    return;
  }

  if (req.user.role !== 'CLINIC_STAFF' || !req.user.clinicId || req.user.clinicId !== targetClinicId) {
    await recordAuditLog({
      actorUserId: req.user.id,
      actorRole: req.user.role,
      action: 'ACCESS_DENIED',
      resourceType: 'CLINIC',
      resourceId: targetClinicId,
      ipAddress: req.ip ?? null,
      userAgent: req.get('user-agent') ?? null,
      metadata: { reason: 'CLINIC_SCOPE_VIOLATION' },
    });
    next(new AppError(403, 'You are not authorized for this clinic', 'FORBIDDEN'));
    return;
  }

  next();
}
