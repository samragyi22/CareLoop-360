import { Router } from 'express';
import { adminRouter } from './admin.routes';
import { authRouter } from './auth.routes';
import { adminCareRouter, clinicCareRouter, patientCareRouter } from './care.routes';
import { catalogRouter } from './catalog.routes';
import { clinicRouter } from './clinic.routes';
import { healthRouter } from './health.routes';
import { patientRouter } from './patient.routes';
import { phoneWebhookRouter, voiceRouter } from './voice.routes';

export const apiRouter = Router();

apiRouter.use('/health', healthRouter);
apiRouter.use('/auth', authRouter);
apiRouter.use('/catalog', catalogRouter);
// The care routers come first so their paths are matched before the broader routers below.
apiRouter.use('/patient/me', patientCareRouter);
apiRouter.use('/clinic/me', clinicCareRouter);
apiRouter.use('/admin', adminCareRouter);
apiRouter.use('/patient', patientRouter);
apiRouter.use('/clinic', clinicRouter);
apiRouter.use('/admin', adminRouter);
apiRouter.use('/voice/phone', phoneWebhookRouter);
apiRouter.use('/voice', voiceRouter);
