export { User, USER_ROLES, USER_STATUSES, type IUser, type UserRole, type UserStatus } from './User';
export { Patient, type IPatient } from './Patient';
export {
  Clinic,
  CLINIC_VERIFICATION_STATUSES,
  type IClinic,
  type ClinicVerificationStatus,
} from './Clinic';
export { Doctor, type IDoctor } from './Doctor';
export { Service, type IService } from './Service';
export {
  Appointment,
  APPOINTMENT_STATUSES,
  ACTIVE_APPOINTMENT_STATUSES,
  CONFIRMATION_STATUSES,
  type IAppointment,
  type AppointmentStatus,
  type ConfirmationStatus,
} from './Appointment';
export { Availability, type IAvailability } from './Availability';
export {
  Escalation,
  ESCALATION_CATEGORIES,
  ESCALATION_URGENCIES,
  ESCALATION_STATUSES,
  type IEscalation,
  type EscalationCategory,
  type EscalationUrgency,
  type EscalationStatus,
} from './Escalation';
export { SlotLock, type ISlotLock } from './SlotLock';
export {
  Consent,
  CONSENT_PURPOSES,
  CONSENT_STATUSES,
  COMMUNICATION_CHANNELS,
  type IConsent,
  type ConsentPurpose,
  type ConsentStatus,
  type CommunicationChannel,
} from './Consent';
export { RefreshToken, type IRefreshToken } from './RefreshToken';
export { AuditLog, type IAuditLog } from './AuditLog';
