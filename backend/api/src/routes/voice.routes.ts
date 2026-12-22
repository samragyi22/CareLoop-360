import rateLimit from 'express-rate-limit';
import { Router, type Request, type Response } from 'express';
import { authenticate, authorizeRoles } from '../middleware/auth';
import { AppError } from '../middleware/errorHandler';
import { Patient } from '../models/Patient';
import { asyncHandler } from '../utils/asyncHandler';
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

export const voiceRouter = Router();

voiceRouter.use(authenticate);
voiceRouter.use(authorizeRoles('PATIENT'));

voiceRouter.get('/status', (_req: Request, res: Response) => {
  const readiness = getVoiceProviderReadiness();
  res.status(200).json({
    success: true,
    data: readiness,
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

    const { ticket, expiresInMs } = issueVoiceTicket({
      userId: req.user.id,
      patientId: req.user.patientId,
      name: req.user.name,
      preferredLanguage: patient.preferredLanguage,
      timezone: patient.timezone,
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
