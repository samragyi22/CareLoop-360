import bcrypt from 'bcrypt';
import { AppError } from '../middleware/errorHandler';
import { Patient } from '../models/Patient';
import { RefreshToken } from '../models/RefreshToken';
import { User, type UserRole } from '../models/User';
import {
  hashToken,
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken,
} from '../utils/tokens';
import { recordAuditLog } from './audit.service';

const BCRYPT_SALT_ROUNDS = 12;

export interface RequestMeta {
  ipAddress: string | null;
  userAgent: string | null;
}

export interface SanitizedUser {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  role: UserRole;
  status: string;
  clinicId: string | null;
  patientId: string | null;
}

export interface AuthSessionResult {
  accessToken: string;
  refreshToken: string;
  refreshTokenExpiresAt: Date;
  user: SanitizedUser;
}

export interface RegisterInput {
  name: string;
  email: string;
  phone?: string;
  password: string;
  preferredLanguage?: string;
  timezone?: string;
}

export interface LoginInput {
  email: string;
  password: string;
}

async function buildSanitizedUser(
  userId: string,
  name: string,
  email: string,
  phone: string | null,
  role: UserRole,
  status: string,
  clinicId: string | null
): Promise<SanitizedUser> {
  let patientId: string | null = null;
  if (role === 'PATIENT') {
    const patient = await Patient.findOne({ userId }).select('_id').lean();
    patientId = patient ? patient._id.toString() : null;
  }
  return { id: userId, name, email, phone, role, status, clinicId, patientId };
}

async function issueSession(
  user: {
    id: string;
    name: string;
    email: string;
    phone: string | null;
    role: UserRole;
    status: string;
    clinicId: string | null;
  },
  meta: RequestMeta,
  familyId?: string
): Promise<AuthSessionResult> {
  const accessToken = signAccessToken(user.id, user.role);
  const refresh = signRefreshToken(user.id, familyId);

  await RefreshToken.create({
    userId: user.id,
    tokenHash: refresh.tokenHash,
    familyId: refresh.familyId,
    expiresAt: refresh.expiresAt,
    userAgent: meta.userAgent ? meta.userAgent.slice(0, 300) : null,
    ipAddress: meta.ipAddress,
  });

  const sanitizedUser = await buildSanitizedUser(
    user.id,
    user.name,
    user.email,
    user.phone,
    user.role,
    user.status,
    user.clinicId
  );

  return {
    accessToken,
    refreshToken: refresh.token,
    refreshTokenExpiresAt: refresh.expiresAt,
    user: sanitizedUser,
  };
}

export async function registerPatient(
  input: RegisterInput,
  meta: RequestMeta
): Promise<AuthSessionResult> {
  const normalizedEmail = input.email.trim().toLowerCase();
  const existing = await User.findOne({ email: normalizedEmail }).select('_id').lean();
  if (existing) {
    throw new AppError(409, 'An account with this email already exists', 'EMAIL_EXISTS');
  }

  const passwordHash = await bcrypt.hash(input.password, BCRYPT_SALT_ROUNDS);

  // Public registration can ONLY ever create PATIENT accounts.
  const createdUser = await User.create({
    name: input.name.trim(),
    email: normalizedEmail,
    phone: input.phone?.trim() || null,
    passwordHash,
    role: 'PATIENT',
    status: 'ACTIVE',
    clinicId: null,
  });

  try {
    await Patient.create({
      userId: createdUser._id,
      preferredLanguage: input.preferredLanguage?.trim() || 'en',
      timezone: input.timezone?.trim() || 'UTC',
    });
  } catch (err) {
    await User.deleteOne({ _id: createdUser._id });
    throw err;
  }

  await recordAuditLog({
    actorUserId: createdUser._id,
    actorRole: 'PATIENT',
    action: 'AUTH_REGISTER',
    resourceType: 'USER',
    resourceId: createdUser._id.toString(),
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
  });

  return issueSession(
    {
      id: createdUser._id.toString(),
      name: createdUser.name,
      email: createdUser.email,
      phone: createdUser.phone,
      role: createdUser.role,
      status: createdUser.status,
      clinicId: null,
    },
    meta
  );
}

export async function loginUser(
  input: LoginInput,
  meta: RequestMeta
): Promise<AuthSessionResult> {
  const normalizedEmail = input.email.trim().toLowerCase();
  const user = await User.findOne({ email: normalizedEmail }).select('+passwordHash');

  if (!user) {
    await recordAuditLog({
      action: 'AUTH_LOGIN_FAILED',
      resourceType: 'USER',
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      metadata: { reason: 'USER_NOT_FOUND' },
    });
    throw new AppError(401, 'Invalid email or password', 'INVALID_CREDENTIALS');
  }

  const passwordValid = await bcrypt.compare(input.password, user.passwordHash);
  if (!passwordValid) {
    await recordAuditLog({
      actorUserId: user._id,
      actorRole: user.role,
      action: 'AUTH_LOGIN_FAILED',
      resourceType: 'USER',
      resourceId: user._id.toString(),
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      metadata: { reason: 'INVALID_PASSWORD' },
    });
    throw new AppError(401, 'Invalid email or password', 'INVALID_CREDENTIALS');
  }

  if (user.status !== 'ACTIVE') {
    throw new AppError(403, 'Account is not active', 'ACCOUNT_INACTIVE');
  }

  await recordAuditLog({
    actorUserId: user._id,
    actorRole: user.role,
    action: 'AUTH_LOGIN',
    resourceType: 'USER',
    resourceId: user._id.toString(),
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
  });

  return issueSession(
    {
      id: user._id.toString(),
      name: user.name,
      email: user.email,
      phone: user.phone,
      role: user.role,
      status: user.status,
      clinicId: user.clinicId ? user.clinicId.toString() : null,
    },
    meta
  );
}

export async function rotateRefreshToken(
  rawRefreshToken: string,
  meta: RequestMeta
): Promise<AuthSessionResult> {
  let payload;
  try {
    payload = verifyRefreshToken(rawRefreshToken);
  } catch {
    throw new AppError(401, 'Invalid or expired refresh token', 'INVALID_REFRESH_TOKEN');
  }

  const tokenHash = hashToken(rawRefreshToken);
  const stored = await RefreshToken.findOne({ tokenHash });

  if (!stored) {
    throw new AppError(401, 'Refresh token not recognized', 'INVALID_REFRESH_TOKEN');
  }

  if (stored.revokedAt) {
    // Token reuse detected — revoke the entire token family.
    await RefreshToken.updateMany(
      { familyId: stored.familyId, revokedAt: null },
      { $set: { revokedAt: new Date() } }
    );
    await recordAuditLog({
      actorUserId: stored.userId,
      action: 'AUTH_REFRESH_REUSE_DETECTED',
      resourceType: 'REFRESH_TOKEN',
      resourceId: stored.familyId,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });
    throw new AppError(401, 'Session revoked due to token reuse', 'TOKEN_REUSE_DETECTED');
  }

  if (stored.expiresAt.getTime() <= Date.now()) {
    stored.revokedAt = new Date();
    await stored.save();
    throw new AppError(401, 'Refresh token has expired', 'INVALID_REFRESH_TOKEN');
  }

  const user = await User.findById(payload.sub).select('name email phone role status clinicId');
  if (!user || user.status !== 'ACTIVE') {
    stored.revokedAt = new Date();
    await stored.save();
    throw new AppError(401, 'Account is unavailable', 'UNAUTHORIZED');
  }

  const nextAccessToken = signAccessToken(user._id.toString(), user.role);
  const nextRefresh = signRefreshToken(user._id.toString(), stored.familyId);

  stored.revokedAt = new Date();
  stored.replacedByTokenHash = nextRefresh.tokenHash;
  await stored.save();

  await RefreshToken.create({
    userId: user._id,
    tokenHash: nextRefresh.tokenHash,
    familyId: stored.familyId,
    expiresAt: nextRefresh.expiresAt,
    userAgent: meta.userAgent ? meta.userAgent.slice(0, 300) : null,
    ipAddress: meta.ipAddress,
  });

  await recordAuditLog({
    actorUserId: user._id,
    actorRole: user.role,
    action: 'AUTH_REFRESH',
    resourceType: 'USER',
    resourceId: user._id.toString(),
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
  });

  const sanitizedUser = await buildSanitizedUser(
    user._id.toString(),
    user.name,
    user.email,
    user.phone,
    user.role,
    user.status,
    user.clinicId ? user.clinicId.toString() : null
  );

  return {
    accessToken: nextAccessToken,
    refreshToken: nextRefresh.token,
    refreshTokenExpiresAt: nextRefresh.expiresAt,
    user: sanitizedUser,
  };
}

export async function logoutUser(
  rawRefreshToken: string | undefined,
  actor: { id?: string; role?: string } | undefined,
  meta: RequestMeta
): Promise<void> {
  if (rawRefreshToken) {
    const tokenHash = hashToken(rawRefreshToken);
    const stored = await RefreshToken.findOneAndUpdate(
      { tokenHash, revokedAt: null },
      { $set: { revokedAt: new Date() } },
      { returnDocument: 'after' }
    );
    await recordAuditLog({
      actorUserId: actor?.id ?? stored?.userId ?? null,
      actorRole: actor?.role ?? null,
      action: 'AUTH_LOGOUT',
      resourceType: 'REFRESH_TOKEN',
      resourceId: stored?.familyId ?? null,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });
  }
}

export async function getCurrentUser(userId: string): Promise<SanitizedUser> {
  const user = await User.findById(userId)
    .select('name email phone role status clinicId')
    .lean();
  if (!user) {
    throw new AppError(404, 'User not found', 'NOT_FOUND');
  }
  return buildSanitizedUser(
    user._id.toString(),
    user.name,
    user.email,
    user.phone,
    user.role,
    user.status,
    user.clinicId ? user.clinicId.toString() : null
  );
}
