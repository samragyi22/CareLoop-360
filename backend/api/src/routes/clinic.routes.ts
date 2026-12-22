import { Router } from 'express';
import { z } from 'zod';
import {
  getAppointment,
  getAppointments,
  getAvailability,
  getClinicOverviewById,
  getDoctors,
  getEscalations,
  getMyClinicOverview,
  getPatients,
  getServices,
  patchAppointmentReschedule,
  patchAppointmentStatus,
  patchAvailability,
  patchDoctor,
  patchEscalation,
  patchService,
  postAvailability,
  postDoctor,
  postService,
  removeAvailability,
} from '../controllers/clinic.controller';
import { ESCALATION_STATUSES } from '../models/Escalation';
import {
  authenticate,
  authorizeClinicScope,
  authorizeRoles,
} from '../middleware/auth';
import { validate } from '../middleware/validate';

const objectIdString = z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid identifier');
const timeString = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Time must be HH:MM');

const createDoctorSchema = z.strictObject({
  name: z.string().trim().min(2).max(120),
  specialty: z.string().trim().min(2).max(120),
  active: z.boolean().optional(),
});

const updateDoctorSchema = z.strictObject({
  name: z.string().trim().min(2).max(120).optional(),
  specialty: z.string().trim().min(2).max(120).optional(),
  active: z.boolean().optional(),
});

const createServiceSchema = z.strictObject({
  name: z.string().trim().min(2).max(140),
  description: z.string().trim().max(1000).optional(),
  specialty: z.string().trim().min(2).max(120),
  durationMinutes: z.number().int().min(5).max(480),
  preparationInstructions: z.string().trim().max(2000).optional(),
  active: z.boolean().optional(),
});

const updateServiceSchema = z.strictObject({
  name: z.string().trim().min(2).max(140).optional(),
  description: z.string().trim().max(1000).optional(),
  specialty: z.string().trim().min(2).max(120).optional(),
  durationMinutes: z.number().int().min(5).max(480).optional(),
  preparationInstructions: z.string().trim().max(2000).optional(),
  active: z.boolean().optional(),
});

const createAvailabilitySchema = z.strictObject({
  doctorId: objectIdString,
  dayOfWeek: z.number().int().min(0).max(6),
  startTime: timeString,
  endTime: timeString,
  slotDurationMinutes: z.number().int().min(5).max(240),
  timezone: z.string().trim().min(1).max(64),
  active: z.boolean().optional(),
});

const updateAvailabilitySchema = z.strictObject({
  dayOfWeek: z.number().int().min(0).max(6).optional(),
  startTime: timeString.optional(),
  endTime: timeString.optional(),
  slotDurationMinutes: z.number().int().min(5).max(240).optional(),
  timezone: z.string().trim().min(1).max(64).optional(),
  active: z.boolean().optional(),
});

const appointmentStatusSchema = z.strictObject({
  status: z.enum(['PENDING', 'CONFIRMED', 'REJECTED', 'CANCELLED', 'COMPLETED', 'NO_SHOW']),
  statusReason: z.string().trim().max(500).optional(),
  preparationInstructions: z.string().trim().max(2000).optional(),
});

const rescheduleSchema = z.strictObject({
  appointmentDate: z.string().min(1),
  timezone: z.string().trim().min(1).max(64).optional(),
  reason: z.string().trim().max(500).optional(),
});

export const clinicRouter = Router();

clinicRouter.use(authenticate);

clinicRouter.get('/me', authorizeRoles('CLINIC_STAFF'), getMyClinicOverview);

clinicRouter.get('/me/doctors', authorizeRoles('CLINIC_STAFF'), getDoctors);
clinicRouter.post(
  '/me/doctors',
  authorizeRoles('CLINIC_STAFF'),
  validate({ body: createDoctorSchema }),
  postDoctor
);
clinicRouter.patch(
  '/me/doctors/:doctorId',
  authorizeRoles('CLINIC_STAFF'),
  validate({ body: updateDoctorSchema }),
  patchDoctor
);

clinicRouter.get('/me/services', authorizeRoles('CLINIC_STAFF'), getServices);
clinicRouter.post(
  '/me/services',
  authorizeRoles('CLINIC_STAFF'),
  validate({ body: createServiceSchema }),
  postService
);
clinicRouter.patch(
  '/me/services/:serviceId',
  authorizeRoles('CLINIC_STAFF'),
  validate({ body: updateServiceSchema }),
  patchService
);

clinicRouter.get('/me/availability', authorizeRoles('CLINIC_STAFF'), getAvailability);
clinicRouter.post(
  '/me/availability',
  authorizeRoles('CLINIC_STAFF'),
  validate({ body: createAvailabilitySchema }),
  postAvailability
);
clinicRouter.patch(
  '/me/availability/:availabilityId',
  authorizeRoles('CLINIC_STAFF'),
  validate({ body: updateAvailabilitySchema }),
  patchAvailability
);
clinicRouter.delete(
  '/me/availability/:availabilityId',
  authorizeRoles('CLINIC_STAFF'),
  removeAvailability
);

clinicRouter.get('/me/appointments', authorizeRoles('CLINIC_STAFF'), getAppointments);
clinicRouter.get(
  '/me/appointments/:appointmentId',
  authorizeRoles('CLINIC_STAFF'),
  getAppointment
);
clinicRouter.patch(
  '/me/appointments/:appointmentId/status',
  authorizeRoles('CLINIC_STAFF'),
  validate({ body: appointmentStatusSchema }),
  patchAppointmentStatus
);
clinicRouter.patch(
  '/me/appointments/:appointmentId/reschedule',
  authorizeRoles('CLINIC_STAFF'),
  validate({ body: rescheduleSchema }),
  patchAppointmentReschedule
);

clinicRouter.get('/me/patients', authorizeRoles('CLINIC_STAFF'), getPatients);
clinicRouter.get('/me/escalations', authorizeRoles('CLINIC_STAFF'), getEscalations);
clinicRouter.patch(
  '/me/escalations/:escalationId',
  authorizeRoles('CLINIC_STAFF'),
  validate({ body: z.strictObject({ status: z.enum(ESCALATION_STATUSES) }) }),
  patchEscalation
);

clinicRouter.get(
  '/:clinicId/overview',
  authorizeRoles('CLINIC_STAFF', 'ADMIN'),
  authorizeClinicScope,
  getClinicOverviewById
);
