import rateLimit from 'express-rate-limit';
import { Router, type Request, type Response } from 'express';
import { authenticate, authorizeRoles } from '../middleware/auth';
import { AppError } from '../middleware/errorHandler';
import { getLlmBudget } from '../agents/groqToolRunner';
import { Outreach } from '../models/Outreach';
import { Patient } from '../models/Patient';
import { asyncHandler } from '../utils/asyncHandler';
import { isFromTwilio, recordCallEnded } from '../voice/telephony';
import { issueVoiceTicket } from '../voice/tickets';
import { getVoiceProviderReadiness } from '../voice/voiceGateway';

const voiceSessionRateLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  max: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: {
    success: false,
    error: {
      code: 'VOICE_RATE_LIMIT_EXCEEDED',
      message: 'Too many voice session attempts. Please wait a moment and try again.',
    },
  },
});

// Twilio reports here when a phone call ends. It is not a signed-in user: the request is trusted
// only if it carries Twilio's signature for this account.
export const phoneWebhookRouter = Router();

phoneWebhookRouter.post(
  '/status',
  asyncHandler(async (req: Request, res: Response) => {
    const params = (req.body ?? {}) as Record<string, string>;
    if (!isFromTwilio(params, req.get('x-twilio-signature'))) {
      throw new AppError(403, 'Signature check failed', 'FORBIDDEN');
    }
    if (typeof params.CallSid === 'string' && typeof params.CallStatus === 'string') {
      await recordCallEnded(params.CallSid, params.CallStatus);
    }
    res.status(204).end();
  })
);

export const voiceRouter = Router();

voiceRouter.use(authenticate);
voiceRouter.use(authorizeRoles('PATIENT'));

voiceRouter.get('/status', (_req: Request, res: Response) => {
  const readiness = getVoiceProviderReadiness();
  res.status(200).json({
    success: true,
    data: { ...readiness, llmBudget: getLlmBudget() },
  });
});

voiceRouter.post(
  '/session',
  voiceSessionRateLimiter,
  asyncHandler(async (req: Request, res: Response) => {
    const readiness = getVoiceProviderReadiness();
    if (!readiness.configured) {
      throw new AppError(
        503,
        `Real-time voice providers are not configured on this server (missing: ${readiness.missingProviders.join(', ')})`,
        'VOICE_NOT_CONFIGURED',
        { missingProviders: readiness.missingProviders }
      );
    }

    if (!req.user?.patientId) {
      throw new AppError(404, 'Patient profile not found for this account', 'NOT_FOUND');
    }

    const patient = await Patient.findById(req.user.patientId)
      .select('preferredLanguage timezone')
      .lean();
    if (!patient) {
      throw new AppError(404, 'Patient profile not found for this account', 'NOT_FOUND');
    }

    // Answering a call CareLoop placed for the clinic: it must be this patient's, and still ringing.
    let outreachId: string | null = null;
    const requested: unknown = req.body?.outreachId;
    if (requested !== undefined && requested !== null) {
      if (typeof requested !== 'string' || !/^[0-9a-fA-F]{24}$/.test(requested)) {
        throw new AppError(400, 'Invalid call identifier', 'INVALID_ID');
      }
      const due = await Outreach.exists({
        _id: requested,
        patientId: req.user.patientId,
        status: 'DUE',
      });
      if (!due) {
        throw new AppError(409, 'That call is no longer waiting', 'OUTREACH_NOT_DUE');
      }
      outreachId = requested;
    }

    const { ticket, expiresInMs } = issueVoiceTicket({
      userId: req.user.id,
      patientId: req.user.patientId,
      name: req.user.name,
      preferredLanguage: patient.preferredLanguage,
      timezone: patient.timezone,
      outreachId,
      channel: 'BROWSER',
    });

    res.status(201).json({
      success: true,
      data: {
        ticket,
        expiresInMs,
        wsPath: '/api/v1/voice/ws',
        supportedLanguages: readiness.supportedLanguages,
      },
    });
  })
);
