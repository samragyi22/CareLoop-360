import { Router, type Request, type RequestHandler } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { authenticate, authorizeRoles } from '../middleware/auth';
import { AppError } from '../middleware/errorHandler';
import { validate } from '../middleware/validate';
import { OUTREACH_CATEGORIES } from '../models/Outreach';
import {
  addClinicNote,
  authorizeCaregiver,
  cancelOutreach,
  createClinicTask,
  createOutreach,
  getCareAnalytics,
  getClinicCareSummary,
  getPatientCareRecord,
  getPatientChart,
  listCaregivers,
  listClinicHealthUpdates,
  listClinicOutreach,
  listClinicStaff,
  listClinicTasks,
  listPatientOutreach,
  markHealthUpdateReviewed,
  respondToEscalation,
  retryOutreach,
  revokeCaregiver,
  ringOutreach,
  setClinicTaskStatus,
} from '../services/care.service';
import { asyncHandler } from '../utils/asyncHandler';
import { ringOwnPhone } from '../voice/telephony';

const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid identifier');
const phone = z.string().trim().regex(/^\+?[0-9\s\-()]{7,20}$/, 'Invalid phone number');

const meta = (req: Request) => ({ ipAddress: req.ip ?? null, userAgent: req.get('user-agent') ?? null });
const query = (req: Request) => req.query as Record<string, unknown>;

function clinicOf(req: Request): string {
  if (!req.user?.clinicId) {
    throw new AppError(403, 'Your account is not yet assigned to an authorized clinic', 'CLINIC_NOT_ASSIGNED');
  }
  return req.user.clinicId;
}

function patientOf(req: Request): string {
  if (!req.user?.patientId) {
    throw new AppError(404, 'Patient profile not found for this account', 'NOT_FOUND');
  }
  return req.user.patientId;
}

// Middleware is attached per route, so requests for the older /clinic and /patient routes pass
// straight through without being authenticated twice.
const staff: RequestHandler[] = [authenticate, authorizeRoles('CLINIC_STAFF')];
const patient: RequestHandler[] = [authenticate, authorizeRoles('PATIENT')];
const admin: RequestHandler[] = [authenticate, authorizeRoles('ADMIN')];

// --- Clinic staff: mounted at /clinic/me ---
export const clinicCareRouter = Router();

clinicCareRouter.get(
  '/care-summary',
  staff,
  asyncHandler(async (req, res) => {
    res.json({ success: true, data: await getClinicCareSummary(clinicOf(req)) });
  })
);

clinicCareRouter.get(
  '/analytics',
  staff,
  asyncHandler(async (req, res) => {
    res.json({ success: true, data: await getCareAnalytics(clinicOf(req), Number(req.query.days ?? 14)) });
  })
);

clinicCareRouter.post(
  '/escalations/:escalationId/respond',
  staff,
  validate({
    body: z.strictObject({
      response: z.string().trim().min(2, 'Write a reply first').max(1000),
      doctorId: objectId.optional(),
      deliverByCall: z.boolean().default(true),
    }),
  }),
  asyncHandler(async (req, res) => {
    const escalation = await respondToEscalation(
      req.user!.id,
      clinicOf(req),
      req.params.escalationId,
      req.body,
      meta(req)
    );
    const phone =
      req.body.deliverByCall && escalation.responseOutreachId
        ? await ringOutreach(clinicOf(req), escalation.responseOutreachId.toString())
        : null;
    res.json({ success: true, data: { escalation, phone } });
  })
);

clinicCareRouter.get(
  '/outreach',
  staff,
  asyncHandler(async (req, res) => {
    res.json({ success: true, data: await listClinicOutreach(clinicOf(req), query(req)) });
  })
);

const createOutreachSchema = z
  .strictObject({
    patientId: objectId,
    kind: z.enum(['INSTRUCTION', 'FOLLOW_UP']),
    category: z.enum(OUTREACH_CATEGORIES).optional(),
    message: z.string().trim().max(1000).optional(),
    questions: z.array(z.string().trim().min(3).max(240)).max(5).optional(),
    doctorId: objectId.optional(),
    scheduledFor: z.string().min(1).optional(),
    appointmentId: objectId.optional(),
    shareWithCaregiver: z.boolean().optional(),
  })
  .superRefine((value, ctx) => {
    if (value.kind === 'INSTRUCTION' && (value.message ?? '').length < 4) {
      ctx.addIssue({ code: 'custom', path: ['message'], message: 'Write the instruction to be read out' });
    }
    if (value.kind === 'FOLLOW_UP' && (value.questions ?? []).length === 0) {
      ctx.addIssue({ code: 'custom', path: ['questions'], message: 'Add at least one question to ask' });
    }
  });

clinicCareRouter.post(
  '/outreach',
  staff,
  validate({ body: createOutreachSchema }),
  asyncHandler(async (req, res) => {
    const outreach = await createOutreach(req.user!.id, clinicOf(req), req.body, meta(req));
    // `phone` tells the clinic whether the patient's phone is ringing and, if not, why.
    const phone = outreach.status === 'DUE' ? await ringOutreach(clinicOf(req), outreach._id.toString()) : null;
    res.status(201).json({ success: true, data: { outreach, phone } });
  })
);

clinicCareRouter.post(
  '/outreach/:outreachId/ring',
  staff,
  asyncHandler(async (req, res) => {
    res.json({ success: true, data: { phone: await ringOutreach(clinicOf(req), req.params.outreachId) } });
  })
);

clinicCareRouter.post(
  '/outreach/:outreachId/cancel',
  staff,
  asyncHandler(async (req, res) => {
    const outreach = await cancelOutreach(req.user!.id, clinicOf(req), req.params.outreachId, meta(req));
    res.json({ success: true, data: { outreach } });
  })
);

clinicCareRouter.post(
  '/outreach/:outreachId/retry',
  staff,
  asyncHandler(async (req, res) => {
    const outreach = await retryOutreach(req.user!.id, clinicOf(req), req.params.outreachId, meta(req));
    const phone = await ringOutreach(clinicOf(req), outreach._id.toString());
    res.status(201).json({ success: true, data: { outreach, phone } });
  })
);

clinicCareRouter.get(
  '/patients/:patientId/chart',
  staff,
  asyncHandler(async (req, res) => {
    res.json({ success: true, data: await getPatientChart(clinicOf(req), req.params.patientId) });
  })
);

clinicCareRouter.post(
  '/patients/:patientId/notes',
  staff,
  validate({ body: z.strictObject({ summary: z.string().trim().min(2).max(800) }) }),
  asyncHandler(async (req, res) => {
    const note = await addClinicNote(
      req.user!.id,
      clinicOf(req),
      req.params.patientId,
      req.body.summary,
      meta(req)
    );
    res.status(201).json({ success: true, data: { note } });
  })
);

clinicCareRouter.get(
  '/health-updates',
  staff,
  asyncHandler(async (req, res) => {
    res.json({ success: true, data: await listClinicHealthUpdates(clinicOf(req), query(req)) });
  })
);

clinicCareRouter.post(
  '/health-updates/:healthUpdateId/review',
  staff,
  asyncHandler(async (req, res) => {
    const update = await markHealthUpdateReviewed(
      req.user!.id,
      clinicOf(req),
      req.params.healthUpdateId,
      meta(req)
    );
    res.json({ success: true, data: { update } });
  })
);

clinicCareRouter.get(
  '/tasks',
  staff,
  asyncHandler(async (req, res) => {
    res.json({ success: true, data: await listClinicTasks(clinicOf(req), query(req)) });
  })
);

clinicCareRouter.post(
  '/tasks',
  staff,
  validate({
    body: z.strictObject({
      title: z.string().trim().min(3).max(160),
      note: z.string().trim().max(600).optional(),
      patientId: objectId.optional(),
      dueAt: z.string().min(1).optional(),
      assignedToUserId: objectId.optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const task = await createClinicTask(req.user!.id, clinicOf(req), req.body, meta(req));
    res.status(201).json({ success: true, data: { task } });
  })
);

clinicCareRouter.patch(
  '/tasks/:taskId',
  staff,
  validate({ body: z.strictObject({ status: z.enum(['OPEN', 'DONE']) }) }),
  asyncHandler(async (req, res) => {
    const task = await setClinicTaskStatus(
      req.user!.id,
      clinicOf(req),
      req.params.taskId,
      req.body.status,
      meta(req)
    );
    res.json({ success: true, data: { task } });
  })
);

clinicCareRouter.get(
  '/staff',
  staff,
  asyncHandler(async (req, res) => {
    res.json({ success: true, data: { items: await listClinicStaff(clinicOf(req)) } });
  })
);

// --- Patients: mounted at /patient/me ---
export const patientCareRouter = Router();

patientCareRouter.get(
  '/outreach',
  patient,
  asyncHandler(async (req, res) => {
    res.json({ success: true, data: await listPatientOutreach(patientOf(req)) });
  })
);

// Each of these places a real phone call, so one account cannot keep pressing the button.
const ownPhoneLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 6,
  keyGenerator: (req) => (req as Request).user!.id,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: {
    success: false,
    error: {
      code: 'PHONE_RATE_LIMIT_EXCEEDED',
      message: 'CareLoop has rung you several times in the last few minutes. Please try again a little later.',
    },
  },
});

patientCareRouter.post(
  '/ring-my-phone',
  patient,
  ownPhoneLimiter,
  asyncHandler(async (req, res) => {
    res.json({ success: true, data: { phone: await ringOwnPhone(patientOf(req)) } });
  })
);

patientCareRouter.get(
  '/care-record',
  patient,
  asyncHandler(async (req, res) => {
    res.json({ success: true, data: await getPatientCareRecord(patientOf(req)) });
  })
);

patientCareRouter.get(
  '/caregivers',
  patient,
  asyncHandler(async (req, res) => {
    res.json({ success: true, data: { items: await listCaregivers(patientOf(req)) } });
  })
);

patientCareRouter.post(
  '/caregivers',
  patient,
  validate({
    body: z.strictObject({
      name: z.string().trim().min(2).max(120),
      relationship: z.string().trim().min(2).max(60),
      phone,
      canReceiveUpdates: z.boolean().optional(),
      canManageAppointments: z.boolean().optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const caregiver = await authorizeCaregiver(req.user!.id, patientOf(req), req.body, meta(req));
    res.status(201).json({ success: true, data: { caregiver } });
  })
);

patientCareRouter.delete(
  '/caregivers/:caregiverId',
  patient,
  asyncHandler(async (req, res) => {
    const caregiver = await revokeCaregiver(req.user!.id, patientOf(req), req.params.caregiverId, meta(req));
    res.json({ success: true, data: { caregiver } });
  })
);

// --- Admin: mounted at /admin ---
export const adminCareRouter = Router();

adminCareRouter.get(
  '/analytics',
  admin,
  asyncHandler(async (req, res) => {
    res.json({ success: true, data: await getCareAnalytics(null, Number(req.query.days ?? 14)) });
  })
);
