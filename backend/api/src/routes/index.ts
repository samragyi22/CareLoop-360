import { Router } from 'express';
import { adminRouter } from './admin.routes';
import { authRouter } from './auth.routes';
import { catalogRouter } from './catalog.routes';
import { clinicRouter } from './clinic.routes';
import { healthRouter } from './health.routes';
import { patientRouter } from './patient.routes';
import { voiceRouter } from './voice.routes';

export const apiRouter = Router();

apiRouter.use('/health', healthRouter);
apiRouter.use('/auth', authRouter);
apiRouter.use('/catalog', catalogRouter);
apiRouter.use('/patient', patientRouter);
apiRouter.use('/clinic', clinicRouter);
apiRouter.use('/admin', adminRouter);
apiRouter.use('/voice', voiceRouter);
