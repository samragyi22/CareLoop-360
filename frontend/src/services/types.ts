export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface PaginatedResult<T> {
  items: T[];
  pagination: PaginationMeta;
}

export type AppointmentStatus =
  | 'REQUESTED'
  | 'PENDING'
  | 'CONFIRMED'
  | 'RESCHEDULED'
  | 'CANCELLED'
  | 'REJECTED'
  | 'COMPLETED'
  | 'NO_SHOW';

export type ConfirmationStatus =
  | 'UNCONFIRMED'
  | 'CLINIC_CONFIRMED'
  | 'PENDING_PROVIDER'
  | 'PROVIDER_CONFIRMED'
  | 'FAILED';

export type ClinicVerificationStatus = 'PENDING' | 'VERIFIED' | 'REJECTED' | 'SUSPENDED';

export type ConsentPurpose =
  | 'APPOINTMENT_REMINDERS'
  | 'FOLLOW_UP_CALLS'
  | 'VOICE_RECORDING'
  | 'PREPARATION_INSTRUCTIONS'
  | 'ADMINISTRATIVE_UPDATES';

export type CommunicationChannel = 'VOICE_CALL' | 'BROWSER_VOICE' | 'SMS' | 'EMAIL';
export type ConsentStatus = 'GRANTED' | 'REVOKED' | 'PENDING';

export interface ClinicRecord {
  _id: string;
  name: string;
  address: {
    street: string;
    city: string;
    state: string;
    postalCode: string;
    country: string;
  };
  contactDetails: {
    phone: string;
    email: string;
    website?: string;
  };
  verificationStatus: ClinicVerificationStatus;
  createdAt?: string;
}

export interface DoctorRecord {
  _id: string;
  clinicId: string;
  name: string;
  specialty: string;
  active: boolean;
}

export interface ServiceRecord {
  _id: string;
  clinicId: string;
  name: string;
  description: string;
  specialty: string;
  durationMinutes: number;
  preparationInstructions: string;
  active: boolean;
}

export interface AvailabilityRecord {
  _id: string;
  clinicId: string;
  doctorId: DoctorRecord | string;
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  slotDurationMinutes: number;
  timezone: string;
  active: boolean;
}

export interface ConsentRecord {
  _id: string;
  patientId?: string;
  consentPurpose: ConsentPurpose;
  communicationChannel: CommunicationChannel;
  status: ConsentStatus;
  grantedAt: string | null;
  revokedAt: string | null;
}

export interface PatientProfileRecord {
  _id: string;
  preferredLanguage: string;
  timezone: string;
  communicationPreferences: {
    voiceCalls: boolean;
    sms: boolean;
    email: boolean;
    preferredCallWindow?: {
      start: string;
      end: string;
    };
  };
  userId: {
    _id?: string;
    name: string;
    email: string;
    phone: string | null;
    role?: string;
    status?: string;
  };
}

export interface AppointmentRecord {
  _id: string;
  patientId: PatientProfileRecord | string;
  clinicId: ClinicRecord;
  doctorId: DoctorRecord;
  serviceId: ServiceRecord;
  appointmentDate: string;
  endDate: string;
  durationMinutes: number;
  timezone: string;
  status: AppointmentStatus;
  confirmationStatus: ConfirmationStatus;
  externalProviderBookingId: string | null;
  reason: string;
  statusReason: string;
  preparationInstructions: string;
  createdAt: string;
  updatedAt: string;
}

export interface TimeSlot {
  start: string;
  end: string;
  timezone: string;
  displayTime: string;
}

export const DAY_LABELS = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];
