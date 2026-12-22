import { AppError } from '../middleware/errorHandler';
import { Appointment } from '../models/Appointment';
import { AuditLog } from '../models/AuditLog';
import { Clinic } from '../models/Clinic';
import { Consent } from '../models/Consent';
import { Doctor } from '../models/Doctor';
import { Patient } from '../models/Patient';
import { Service } from '../models/Service';
import { User } from '../models/User';

export async function getPatientProfileById(patientId: string) {
  const patient = await Patient.findById(patientId)
    .populate('userId', 'name email phone role status')
    .lean();
  if (!patient) {
    throw new AppError(404, 'Patient record not found', 'NOT_FOUND');
  }
  return patient;
}

export async function getPatientAppointments(patientId: string) {
  return Appointment.find({ patientId })
    .populate('clinicId', 'name address contactDetails verificationStatus')
    .populate('doctorId', 'name specialty')
    .populate('serviceId', 'name durationMinutes specialty')
    .sort({ appointmentDate: -1 })
    .lean();
}

export async function getPatientConsents(patientId: string) {
  return Consent.find({ patientId }).sort({ consentPurpose: 1 }).lean();
}

export async function getClinicOverview(clinicId: string) {
  const clinic = await Clinic.findById(clinicId).lean();
  if (!clinic) {
    throw new AppError(404, 'Clinic not found', 'NOT_FOUND');
  }

  const [doctorCount, activeDoctorCount, serviceCount, appointmentCount] = await Promise.all([
    Doctor.countDocuments({ clinicId }),
    Doctor.countDocuments({ clinicId, active: true }),
    Service.countDocuments({ clinicId }),
    Appointment.countDocuments({ clinicId }),
  ]);

  return {
    clinic,
    counts: {
      doctors: doctorCount,
      activeDoctors: activeDoctorCount,
      services: serviceCount,
      appointments: appointmentCount,
    },
  };
}

export async function getAdminOverview() {
  const [users, patients, clinics, doctors, services, appointments, recentAuditLogs] =
    await Promise.all([
      User.countDocuments(),
      Patient.countDocuments(),
      Clinic.countDocuments(),
      Doctor.countDocuments(),
      Service.countDocuments(),
      Appointment.countDocuments(),
      AuditLog.find()
        .sort({ createdAt: -1 })
        .limit(20)
        .select('actorRole action resourceType resourceId createdAt')
        .lean(),
    ]);

  return {
    counts: {
      users,
      patients,
      clinics,
      doctors,
      services,
      appointments,
    },
    recentAuditLogs,
  };
}
