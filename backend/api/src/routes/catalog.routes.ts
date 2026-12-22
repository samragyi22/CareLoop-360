import { Router } from 'express';
import {
  getClinicDoctors,
  getClinics,
  getClinicServices,
  getDoctorSlots,
} from '../controllers/catalog.controller';
import { authenticate } from '../middleware/auth';

export const catalogRouter = Router();

catalogRouter.use(authenticate);

catalogRouter.get('/clinics', getClinics);
catalogRouter.get('/clinics/:clinicId/doctors', getClinicDoctors);
catalogRouter.get('/clinics/:clinicId/services', getClinicServices);
catalogRouter.get('/doctors/:doctorId/slots', getDoctorSlots);
