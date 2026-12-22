import mongoose from 'mongoose';
import { AppError } from '../middleware/errorHandler';
import { Clinic } from '../models/Clinic';
import { Doctor } from '../models/Doctor';
import { Service } from '../models/Service';
import {
  buildPaginationMeta,
  getAvailableSlotsForDate,
  parsePagination,
} from '../utils/schedule';

export async function listVerifiedClinics(query: Record<string, unknown>) {
  const params = parsePagination(query);
  const filter: Record<string, unknown> = { verificationStatus: 'VERIFIED' };
  const search = typeof query.search === 'string' ? query.search.trim() : '';
  if (search) {
    filter.name = { $regex: search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
  }

  const [items, total] = await Promise.all([
    Clinic.find(filter)
      .select('name address contactDetails verificationStatus')
      .sort({ name: 1 })
      .skip(params.skip)
      .limit(params.limit)
      .lean(),
    Clinic.countDocuments(filter),
  ]);

  return { items, pagination: buildPaginationMeta(total, params) };
}

export async function listPublicClinicDoctors(clinicId: string) {
  if (!mongoose.Types.ObjectId.isValid(clinicId)) {
    throw new AppError(400, 'Invalid clinic identifier', 'INVALID_ID');
  }
  const clinic = await Clinic.findOne({ _id: clinicId, verificationStatus: 'VERIFIED' })
    .select('_id')
    .lean();
  if (!clinic) {
    throw new AppError(404, 'Verified clinic not found', 'NOT_FOUND');
  }
  return Doctor.find({ clinicId, active: true })
    .select('name specialty clinicId')
    .sort({ name: 1 })
    .lean();
}

export async function listPublicClinicServices(clinicId: string) {
  if (!mongoose.Types.ObjectId.isValid(clinicId)) {
    throw new AppError(400, 'Invalid clinic identifier', 'INVALID_ID');
  }
  const clinic = await Clinic.findOne({ _id: clinicId, verificationStatus: 'VERIFIED' })
    .select('_id')
    .lean();
  if (!clinic) {
    throw new AppError(404, 'Verified clinic not found', 'NOT_FOUND');
  }
  return Service.find({ clinicId, active: true })
    .select('name description specialty durationMinutes preparationInstructions clinicId')
    .sort({ name: 1 })
    .lean();
}

export async function getDoctorAvailableSlots(params: {
  doctorId: string;
  serviceId: string;
  dateStr: string;
}) {
  if (!mongoose.Types.ObjectId.isValid(params.doctorId)) {
    throw new AppError(400, 'Invalid doctor identifier', 'INVALID_ID');
  }
  if (!mongoose.Types.ObjectId.isValid(params.serviceId)) {
    throw new AppError(400, 'Invalid service identifier', 'INVALID_ID');
  }

  const [doctor, service] = await Promise.all([
    Doctor.findOne({ _id: params.doctorId, active: true }).lean(),
    Service.findOne({ _id: params.serviceId, active: true }).lean(),
  ]);

  if (!doctor) {
    throw new AppError(404, 'Active doctor not found', 'NOT_FOUND');
  }
  if (!service) {
    throw new AppError(404, 'Active service not found', 'NOT_FOUND');
  }
  if (doctor.clinicId.toString() !== service.clinicId.toString()) {
    throw new AppError(400, 'Selected doctor and service belong to different clinics', 'CLINIC_MISMATCH');
  }

  const clinic = await Clinic.findOne({
    _id: doctor.clinicId,
    verificationStatus: 'VERIFIED',
  })
    .select('_id')
    .lean();
  if (!clinic) {
    throw new AppError(404, 'Verified clinic not found', 'NOT_FOUND');
  }

  const slots = await getAvailableSlotsForDate({
    clinicId: doctor.clinicId.toString(),
    doctorId: doctor._id.toString(),
    dateStr: params.dateStr,
    durationMinutes: service.durationMinutes,
  });

  return {
    doctorId: doctor._id.toString(),
    serviceId: service._id.toString(),
    durationMinutes: service.durationMinutes,
    date: params.dateStr,
    slots,
  };
}
