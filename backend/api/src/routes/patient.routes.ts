import { Router } from 'express';
import { z } from 'zod';
import {
  cancelMyAppointment,
  createMyAppointment,
  getMyAppointment,
  getMyAppointments,
  getMyConsents,
  getMyProfile,
  getPatientProfile,
  patchMyProfile,
  putMyConsent,
  rescheduleMyAppointment,
} from '../controllers/patient.controller';
import {
  authenticate,
  authorizePatientSelf,
  authorizeRoles,
} from '../middleware/auth';
import { validate } from '../middleware/validate';
import {
  COMMUNICATION_CHANNELS,
  CONSENT_PURPOSES,
  CONSENT_STATUSES,
} from '../models/Consent';

const objectIdString = z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid identifier');

const updateProfileSchema = z.strictObject({
  name: z.string().trim().min(2).max(120).optional(),
  phone: z
    .string()
    .trim()
    .regex(/^\+?[0-9\s\-()]{7,20}$/, 'Invalid phone number format')
    .nullable()
    .optional(),
  preferredLanguage: z.string().trim().min(2).max(16).optional(),
  timezone: z.string().trim().min(1).max(64).optional(),
  communicationPreferences: z
    .strictObject({
      voiceCalls: z.boolean().optional(),
      sms: z.boolean().optional(),
      email: z.boolean().optional(),
      preferredCallWindow: z
        .strictObject({
          start: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Must be HH:MM'),
          end: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Must be HH:MM'),
        })
        .nullable()
        .optional(),
    })
    .optional(),
});

const consentSchema = z.strictObject({
  consentPurpose: z.enum(CONSENT_PURPOSES),
  communicationChannel: z.enum(COMMUNICATION_CHANNELS),
  status: z.enum(CONSENT_STATUSES),
});

const requestAppointmentSchema = z.strictObject({
  clinicId: objectIdString,
  doctorId: objectIdString,
  serviceId: objectIdString,
  appointmentDate: z.string().min(1),
  timezone: z.string().trim().min(1).max(64),
  reason: z.string().trim().max(500).optional(),
});

const rescheduleSchema = z.strictObject({
  appointmentDate: z.string().min(1),
  timezone: z.string().trim().min(1).max(64).optional(),
  reason: z.string().trim().max(500).optional(),
});

const cancelSchema = z.strictObject({
  reason: z.string().trim().max(500).optional(),
});

export const patientRouter = Router();

patientRouter.use(authenticate);

patientRouter.get('/me', authorizeRoles('PATIENT'), getMyProfile);
patientRouter.patch(
  '/me',
  authorizeRoles('PATIENT'),
  validate({ body: updateProfileSchema }),
  patchMyProfile
);
patientRouter.get('/me/appointments', authorizeRoles('PATIENT'), getMyAppointments);
patientRouter.get(
  '/me/appointments/:appointmentId',
  authorizeRoles('PATIENT'),
  getMyAppointment
);
patientRouter.post(
  '/me/appointments',
  authorizeRoles('PATIENT'),
  validate({ body: requestAppointmentSchema }),
  createMyAppointment
);
patientRouter.patch(
  '/me/appointments/:appointmentId/reschedule',
  authorizeRoles('PATIENT'),
  validate({ body: rescheduleSchema }),
  rescheduleMyAppointment
);
patientRouter.patch(
  '/me/appointments/:appointmentId/cancel',
  authorizeRoles('PATIENT'),
  validate({ body: cancelSchema }),
  cancelMyAppointment
);
patientRouter.get('/me/consents', authorizeRoles('PATIENT'), getMyConsents);
patientRouter.put(
  '/me/consents',
  authorizeRoles('PATIENT'),
  validate({ body: consentSchema }),
  putMyConsent
);

patientRouter.get(
  '/:patientId/profile',
  authorizeRoles('PATIENT', 'ADMIN'),
  authorizePatientSelf,
  getPatientProfile
);
