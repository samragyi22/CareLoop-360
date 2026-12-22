import bcrypt from 'bcrypt';
import mongoose from 'mongoose';
import { AppError } from '../middleware/errorHandler';
import { Appointment } from '../models/Appointment';
import { AuditLog } from '../models/AuditLog';
import {
  Clinic,
  CLINIC_VERIFICATION_STATUSES,
  type ClinicVerificationStatus,
} from '../models/Clinic';
import { Doctor } from '../models/Doctor';
import {
  Escalation,
  ESCALATION_STATUSES,
  ESCALATION_URGENCIES,
  type EscalationStatus,
  type EscalationUrgency,
} from '../models/Escalation';
import { Patient } from '../models/Patient';
import { RefreshToken } from '../models/RefreshToken';
import { Service } from '../models/Service';
import { User, USER_ROLES, USER_STATUSES, type UserRole, type UserStatus } from '../models/User';
import { buildPaginationMeta, parsePagination } from '../utils/schedule';
import { recordAuditLog, type AuditEvent } from './audit.service';

type RequestMeta = Pick<AuditEvent, 'ipAddress' | 'userAgent'>;
const BCRYPT_SALT_ROUNDS = 12;

export async function getAdminDashboardOverview() {
  const [
    usersTotal,
    patientsTotal,
    clinicStaffTotal,
    adminsTotal,
    clinicsTotal,
    verifiedClinics,
    pendingClinics,
    doctorsTotal,
    servicesTotal,
    appointmentsTotal,
    pendingAppointments,
    recentAuditLogs,
  ] = await Promise.all([
    User.countDocuments(),
    User.countDocuments({ role: 'PATIENT' }),
    User.countDocuments({ role: 'CLINIC_STAFF' }),
    User.countDocuments({ role: 'ADMIN' }),
    Clinic.countDocuments(),
    Clinic.countDocuments({ verificationStatus: 'VERIFIED' }),
    Clinic.countDocuments({ verificationStatus: 'PENDING' }),
    Doctor.countDocuments(),
    Service.countDocuments(),
    Appointment.countDocuments(),
    Appointment.countDocuments({ status: { $in: ['REQUESTED', 'PENDING'] } }),
    AuditLog.find()
      .sort({ createdAt: -1 })
      .limit(15)
      .select('actorRole action resourceType resourceId createdAt')
      .lean(),
  ]);

  return {
    counts: {
      users: usersTotal,
      patients: patientsTotal,
      clinicStaff: clinicStaffTotal,
      admins: adminsTotal,
      clinics: clinicsTotal,
      verifiedClinics,
      pendingClinics,
      doctors: doctorsTotal,
      services: servicesTotal,
      appointments: appointmentsTotal,
      pendingAppointments,
    },
    recentAuditLogs,
  };
}

// --- Clinics ---
export async function listAdminClinics(query: Record<string, unknown>) {
  const params = parsePagination(query);
  const filter: Record<string, unknown> = {};

  if (
    typeof query.verificationStatus === 'string' &&
    CLINIC_VERIFICATION_STATUSES.includes(query.verificationStatus as ClinicVerificationStatus)
  ) {
    filter.verificationStatus = query.verificationStatus;
  }

  const search = typeof query.search === 'string' ? query.search.trim() : '';
  if (search) {
    filter.name = { $regex: search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
  }

  const [items, total] = await Promise.all([
    Clinic.find(filter).sort({ createdAt: -1 }).skip(params.skip).limit(params.limit).lean(),
    Clinic.countDocuments(filter),
  ]);

  return { items, pagination: buildPaginationMeta(total, params) };
}

export async function getAdminClinicById(clinicId: string) {
  if (!mongoose.Types.ObjectId.isValid(clinicId)) {
    throw new AppError(400, 'Invalid clinic identifier', 'INVALID_ID');
  }
  const clinic = await Clinic.findById(clinicId).lean();
  if (!clinic) {
    throw new AppError(404, 'Clinic not found', 'NOT_FOUND');
  }

  const [doctors, services, staffCount, appointments] = await Promise.all([
    Doctor.countDocuments({ clinicId }),
    Service.countDocuments({ clinicId }),
    User.countDocuments({ clinicId, role: 'CLINIC_STAFF' }),
    Appointment.countDocuments({ clinicId }),
  ]);

  return {
    clinic,
    counts: { doctors, services, staff: staffCount, appointments },
  };
}

export async function createAdminClinic(
  actorUserId: string,
  input: {
    name: string;
    address: {
      street: string;
      city: string;
      state: string;
      postalCode: string;
      country: string;
    };
    contactDetails: {
      phone: string;
      email: string;
      website?: string;
    };
    verificationStatus?: ClinicVerificationStatus;
  },
  meta: RequestMeta
) {
  const clinic = await Clinic.create({
    name: input.name.trim(),
    address: {
      street: input.address.street.trim(),
      city: input.address.city.trim(),
      state: input.address.state.trim(),
      postalCode: input.address.postalCode.trim(),
      country: input.address.country.trim(),
    },
    contactDetails: {
      phone: input.contactDetails.phone.trim(),
      email: input.contactDetails.email.trim().toLowerCase(),
      website: input.contactDetails.website?.trim() || undefined,
    },
    verificationStatus: input.verificationStatus ?? 'PENDING',
  });

  await recordAuditLog({
    actorUserId,
    actorRole: 'ADMIN',
    action: 'CLINIC_CREATED',
    resourceType: 'CLINIC',
    resourceId: clinic._id.toString(),
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
    metadata: { verificationStatus: clinic.verificationStatus },
  });

  return clinic.toObject();
}

export async function updateAdminClinic(
  actorUserId: string,
  clinicId: string,
  input: {
    name?: string;
    address?: Partial<{
      street: string;
      city: string;
      state: string;
      postalCode: string;
      country: string;
    }>;
    contactDetails?: Partial<{
      phone: string;
      email: string;
      website: string;
    }>;
    verificationStatus?: ClinicVerificationStatus;
  },
  meta: RequestMeta
) {
  if (!mongoose.Types.ObjectId.isValid(clinicId)) {
    throw new AppError(400, 'Invalid clinic identifier', 'INVALID_ID');
  }
  const clinic = await Clinic.findById(clinicId);
  if (!clinic) {
    throw new AppError(404, 'Clinic not found', 'NOT_FOUND');
  }

  const prevStatus = clinic.verificationStatus;
  if (input.name !== undefined) clinic.name = input.name.trim();
  if (input.address) {
    if (input.address.street !== undefined) clinic.address.street = input.address.street.trim();
    if (input.address.city !== undefined) clinic.address.city = input.address.city.trim();
    if (input.address.state !== undefined) clinic.address.state = input.address.state.trim();
    if (input.address.postalCode !== undefined) {
      clinic.address.postalCode = input.address.postalCode.trim();
    }
    if (input.address.country !== undefined) clinic.address.country = input.address.country.trim();
  }
  if (input.contactDetails) {
    if (input.contactDetails.phone !== undefined) {
      clinic.contactDetails.phone = input.contactDetails.phone.trim();
    }
    if (input.contactDetails.email !== undefined) {
      clinic.contactDetails.email = input.contactDetails.email.trim().toLowerCase();
    }
    if (input.contactDetails.website !== undefined) {
      clinic.contactDetails.website = input.contactDetails.website.trim() || undefined;
    }
  }
  if (input.verificationStatus !== undefined) {
    clinic.verificationStatus = input.verificationStatus;
  }

  await clinic.save();

  await recordAuditLog({
    actorUserId,
    actorRole: 'ADMIN',
    action:
      prevStatus !== clinic.verificationStatus ? 'CLINIC_VERIFICATION_UPDATED' : 'CLINIC_UPDATED',
    resourceType: 'CLINIC',
    resourceId: clinic._id.toString(),
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
    metadata: { previousStatus: prevStatus, nextStatus: clinic.verificationStatus },
  });

  return clinic.toObject();
}

// --- Users & Clinic Staff Provisioning ---
export async function listAdminUsers(query: Record<string, unknown>) {
  const params = parsePagination(query);
  const filter: Record<string, unknown> = {};

  if (typeof query.role === 'string' && USER_ROLES.includes(query.role as UserRole)) {
    filter.role = query.role;
  }
  if (typeof query.status === 'string' && USER_STATUSES.includes(query.status as UserStatus)) {
    filter.status = query.status;
  }
  const search = typeof query.search === 'string' ? query.search.trim() : '';
  if (search) {
    const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    filter.$or = [
      { name: { $regex: escaped, $options: 'i' } },
      { email: { $regex: escaped, $options: 'i' } },
    ];
  }

  const [items, total] = await Promise.all([
    User.find(filter)
      .select('name email phone role status clinicId createdAt updatedAt')
      .populate('clinicId', 'name verificationStatus')
      .sort({ createdAt: -1 })
      .skip(params.skip)
      .limit(params.limit)
      .lean(),
    User.countDocuments(filter),
  ]);

  return { items, pagination: buildPaginationMeta(total, params) };
}

export async function provisionClinicStaffUser(
  actorUserId: string,
  input: {
    name: string;
    email: string;
    phone?: string;
    password: string;
    clinicId: string;
  },
  meta: RequestMeta
) {
  const clinic = await Clinic.findById(input.clinicId).select('_id name').lean();
  if (!clinic) {
    throw new AppError(404, 'Assigned clinic not found', 'NOT_FOUND');
  }

  const normalizedEmail = input.email.trim().toLowerCase();
  const existing = await User.findOne({ email: normalizedEmail }).select('_id').lean();
  if (existing) {
    throw new AppError(409, 'A user with this email already exists', 'EMAIL_EXISTS');
  }

  const passwordHash = await bcrypt.hash(input.password, BCRYPT_SALT_ROUNDS);

  const created = await User.create({
    name: input.name.trim(),
    email: normalizedEmail,
    phone: input.phone?.trim() || null,
    passwordHash,
    role: 'CLINIC_STAFF',
    status: 'ACTIVE',
    clinicId: clinic._id,
  });

  await recordAuditLog({
    actorUserId,
    actorRole: 'ADMIN',
    action: 'CLINIC_STAFF_PROVISIONED',
    resourceType: 'USER',
    resourceId: created._id.toString(),
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
    metadata: { clinicId: clinic._id.toString() },
  });

  return User.findById(created._id)
    .select('name email phone role status clinicId createdAt updatedAt')
    .populate('clinicId', 'name verificationStatus')
    .lean();
}

export async function updateAdminUserStatus(
  actorUserId: string,
  targetUserId: string,
  status: UserStatus,
  meta: RequestMeta
) {
  if (!mongoose.Types.ObjectId.isValid(targetUserId)) {
    throw new AppError(400, 'Invalid user identifier', 'INVALID_ID');
  }
  if (actorUserId === targetUserId && status !== 'ACTIVE') {
    throw new AppError(400, 'You cannot deactivate your own admin account', 'SELF_DEACTIVATION');
  }

  const user = await User.findById(targetUserId);
  if (!user) {
    throw new AppError(404, 'User not found', 'NOT_FOUND');
  }

  const previousStatus = user.status;
  user.status = status;
  await user.save();

  // Immediately revoke active refresh tokens when suspending/deactivating an account.
  if (status !== 'ACTIVE') {
    await RefreshToken.updateMany(
      { userId: user._id, revokedAt: null },
      { $set: { revokedAt: new Date() } }
    );
  }

  await recordAuditLog({
    actorUserId,
    actorRole: 'ADMIN',
    action: 'USER_STATUS_UPDATED',
    resourceType: 'USER',
    resourceId: user._id.toString(),
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
    metadata: { previousStatus, nextStatus: status },
  });

  return User.findById(user._id)
    .select('name email phone role status clinicId createdAt updatedAt')
    .populate('clinicId', 'name verificationStatus')
    .lean();
}

export async function updateClinicStaffAssignment(
  actorUserId: string,
  targetUserId: string,
  clinicId: string,
  meta: RequestMeta
) {
  if (!mongoose.Types.ObjectId.isValid(targetUserId)) {
    throw new AppError(400, 'Invalid user identifier', 'INVALID_ID');
  }
  const [user, clinic] = await Promise.all([
    User.findById(targetUserId),
    Clinic.findById(clinicId).select('_id').lean(),
  ]);

  if (!user) throw new AppError(404, 'User not found', 'NOT_FOUND');
  if (user.role !== 'CLINIC_STAFF') {
    throw new AppError(400, 'Clinic assignment applies only to CLINIC_STAFF users', 'INVALID_ROLE');
  }
  if (!clinic) throw new AppError(404, 'Clinic not found', 'NOT_FOUND');

  user.clinicId = clinic._id;
  await user.save();

  await recordAuditLog({
    actorUserId,
    actorRole: 'ADMIN',
    action: 'CLINIC_STAFF_REASSIGNED',
    resourceType: 'USER',
    resourceId: user._id.toString(),
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
    metadata: { clinicId: clinic._id.toString() },
  });

  return User.findById(user._id)
    .select('name email phone role status clinicId createdAt updatedAt')
    .populate('clinicId', 'name verificationStatus')
    .lean();
}

// --- Audit Logs ---
export async function listAdminAuditLogs(query: Record<string, unknown>) {
  const params = parsePagination(query);
  const filter: Record<string, unknown> = {};

  if (typeof query.action === 'string' && query.action.trim()) {
    filter.action = {
      $regex: query.action.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
      $options: 'i',
    };
  }
  if (typeof query.actorRole === 'string' && query.actorRole.trim()) {
    filter.actorRole = query.actorRole.trim();
  }
  if (typeof query.resourceType === 'string' && query.resourceType.trim()) {
    filter.resourceType = query.resourceType.trim();
  }

  const [items, total] = await Promise.all([
    AuditLog.find(filter)
      .sort({ createdAt: -1 })
      .skip(params.skip)
      .limit(params.limit)
      .select('actorUserId actorRole action resourceType resourceId ipAddress metadata createdAt')
      .lean(),
    AuditLog.countDocuments(filter),
  ]);

  return { items, pagination: buildPaginationMeta(total, params) };
}

export async function listAdminEscalations(query: Record<string, unknown>) {
  const params = parsePagination(query);
  const filter: Record<string, unknown> = {};
  if (
    typeof query.status === 'string' &&
    ESCALATION_STATUSES.includes(query.status as EscalationStatus)
  ) {
    filter.status = query.status;
  }
  if (
    typeof query.urgency === 'string' &&
    ESCALATION_URGENCIES.includes(query.urgency as EscalationUrgency)
  ) {
    filter.urgency = query.urgency;
  }
  const [items, total] = await Promise.all([
    Escalation.find(filter)
      .populate({
        path: 'patientId',
        select: 'userId',
        populate: { path: 'userId', select: 'name' },
      })
      .populate('clinicId', 'name')
      .populate('acknowledgedByUserId', 'name role')
      .sort({ createdAt: -1 })
      .skip(params.skip)
      .limit(params.limit)
      .lean(),
    Escalation.countDocuments(filter),
  ]);
  return { items, pagination: buildPaginationMeta(total, params) };
}

export async function updateAdminEscalationStatus(
  actorUserId: string,
  escalationId: string,
  status: EscalationStatus,
  meta: RequestMeta
) {
  if (!mongoose.Types.ObjectId.isValid(escalationId)) {
    throw new AppError(400, 'Invalid escalation identifier', 'INVALID_ID');
  }
  const esc = await Escalation.findById(escalationId);
  if (!esc) {
    throw new AppError(404, 'Escalation not found', 'NOT_FOUND');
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
    actorRole: 'ADMIN',
    action: 'ESCALATION_STATUS_UPDATED',
    resourceType: 'ESCALATION',
    resourceId: esc._id.toString(),
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
    metadata: { status },
  });

  return esc.toObject();
}

// Helper for verifying patient record existence when needed
export async function countAllPatients() {
  return Patient.countDocuments();
}
