import { Router } from 'express';
import { z } from 'zod';
import {
  getAuditLogs,
  getClinic,
  getClinics,
  getEscalations,
  getUsers,
  overview,
  patchClinic,
  patchEscalation,
  patchUserClinic,
  patchUserStatus,
  postClinic,
  postClinicStaff,
} from '../controllers/admin.controller';
import { ESCALATION_STATUSES } from '../models/Escalation';
import { authenticate, authorizeRoles } from '../middleware/auth';
import { validate } from '../middleware/validate';
import { CLINIC_VERIFICATION_STATUSES } from '../models/Clinic';
import { USER_STATUSES } from '../models/User';

const objectIdString = z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid identifier');
const phoneRegex = /^\+?[0-9\s\-()]{7,20}$/;

const createClinicSchema = z.strictObject({
  name: z.string().trim().min(2).max(160),
  address: z.strictObject({
    street: z.string().trim().min(1).max(200),
    city: z.string().trim().min(1).max(100),
    state: z.string().trim().min(1).max(100),
    postalCode: z.string().trim().min(1).max(24),
    country: z.string().trim().min(1).max(100),
  }),
  contactDetails: z.strictObject({
    phone: z.string().trim().regex(phoneRegex, 'Invalid clinic phone number'),
    email: z.string().trim().max(254).pipe(z.email('Invalid clinic email')),
    website: z.string().trim().max(256).optional(),
  }),
  verificationStatus: z.enum(CLINIC_VERIFICATION_STATUSES).optional(),
});

const updateClinicSchema = z.strictObject({
  name: z.string().trim().min(2).max(160).optional(),
  address: z
    .strictObject({
      street: z.string().trim().min(1).max(200).optional(),
      city: z.string().trim().min(1).max(100).optional(),
      state: z.string().trim().min(1).max(100).optional(),
      postalCode: z.string().trim().min(1).max(24).optional(),
      country: z.string().trim().min(1).max(100).optional(),
    })
    .optional(),
  contactDetails: z
    .strictObject({
      phone: z.string().trim().regex(phoneRegex, 'Invalid clinic phone number').optional(),
      email: z.string().trim().max(254).pipe(z.email('Invalid clinic email')).optional(),
      website: z.string().trim().max(256).optional(),
    })
    .optional(),
  verificationStatus: z.enum(CLINIC_VERIFICATION_STATUSES).optional(),
});

const provisionStaffSchema = z.strictObject({
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().max(254).pipe(z.email('Valid email address is required')),
  phone: z.string().trim().regex(phoneRegex, 'Invalid phone number').optional(),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .max(128)
    .regex(/[A-Za-z]/, 'Password must contain at least one letter')
    .regex(/[0-9]/, 'Password must contain at least one number'),
  clinicId: objectIdString,
});

const updateUserStatusSchema = z.strictObject({
  status: z.enum(USER_STATUSES),
});

const updateUserClinicSchema = z.strictObject({
  clinicId: objectIdString,
});

export const adminRouter = Router();

adminRouter.use(authenticate);
adminRouter.use(authorizeRoles('ADMIN'));

adminRouter.get('/overview', overview);

adminRouter.get('/clinics', getClinics);
adminRouter.get('/clinics/:clinicId', getClinic);
adminRouter.post('/clinics', validate({ body: createClinicSchema }), postClinic);
adminRouter.patch('/clinics/:clinicId', validate({ body: updateClinicSchema }), patchClinic);

adminRouter.get('/users', getUsers);
adminRouter.post(
  '/users/clinic-staff',
  validate({ body: provisionStaffSchema }),
  postClinicStaff
);
adminRouter.patch(
  '/users/:userId/status',
  validate({ body: updateUserStatusSchema }),
  patchUserStatus
);
adminRouter.patch(
  '/users/:userId/clinic',
  validate({ body: updateUserClinicSchema }),
  patchUserClinic
);

adminRouter.get('/audit-logs', getAuditLogs);
adminRouter.get('/escalations', getEscalations);
adminRouter.patch(
  '/escalations/:escalationId',
  validate({ body: z.strictObject({ status: z.enum(ESCALATION_STATUSES) }) }),
  patchEscalation
);
