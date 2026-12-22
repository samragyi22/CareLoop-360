import { Schema, model, type Document, type Types } from 'mongoose';

export const APPOINTMENT_STATUSES = [
  'REQUESTED',
  'PENDING',
  'CONFIRMED',
  'RESCHEDULED',
  'CANCELLED',
  'REJECTED',
  'COMPLETED',
  'NO_SHOW',
] as const;
export type AppointmentStatus = (typeof APPOINTMENT_STATUSES)[number];

export const ACTIVE_APPOINTMENT_STATUSES: AppointmentStatus[] = [
  'REQUESTED',
  'PENDING',
  'CONFIRMED',
  'RESCHEDULED',
];

export const CONFIRMATION_STATUSES = [
  'UNCONFIRMED',
  'CLINIC_CONFIRMED',
  'PENDING_PROVIDER',
  'PROVIDER_CONFIRMED',
  'FAILED',
] as const;
export type ConfirmationStatus = (typeof CONFIRMATION_STATUSES)[number];

export interface IAppointment extends Document {
  _id: Types.ObjectId;
  patientId: Types.ObjectId;
  clinicId: Types.ObjectId;
  doctorId: Types.ObjectId;
  serviceId: Types.ObjectId;
  appointmentDate: Date;
  endDate: Date;
  durationMinutes: number;
  timezone: string;
  status: AppointmentStatus;
  externalProviderBookingId: string | null;
  idempotencyKey: string | null;
  confirmationStatus: ConfirmationStatus;
  reason: string;
  statusReason: string;
  preparationInstructions: string;
  createdAt: Date;
  updatedAt: Date;
}

const appointmentSchema = new Schema<IAppointment>(
  {
    patientId: {
      type: Schema.Types.ObjectId,
      ref: 'Patient',
      required: true,
    },
    clinicId: {
      type: Schema.Types.ObjectId,
      ref: 'Clinic',
      required: true,
    },
    doctorId: {
      type: Schema.Types.ObjectId,
      ref: 'Doctor',
      required: true,
    },
    serviceId: {
      type: Schema.Types.ObjectId,
      ref: 'Service',
      required: true,
    },
    appointmentDate: {
      type: Date,
      required: true,
    },
    endDate: {
      type: Date,
      required: true,
    },
    durationMinutes: {
      type: Number,
      required: true,
      min: 5,
      max: 480,
      default: 30,
    },
    timezone: {
      type: String,
      required: true,
      trim: true,
      maxlength: 64,
    },
    status: {
      type: String,
      enum: APPOINTMENT_STATUSES,
      required: true,
      default: 'REQUESTED',
    },
    externalProviderBookingId: {
      type: String,
      trim: true,
      default: null,
      maxlength: 160,
    },
    idempotencyKey: {
      type: String,
      trim: true,
      default: null,
      maxlength: 120,
    },
    confirmationStatus: {
      type: String,
      enum: CONFIRMATION_STATUSES,
      required: true,
      default: 'UNCONFIRMED',
    },
    reason: {
      type: String,
      trim: true,
      default: '',
      maxlength: 500,
    },
    statusReason: {
      type: String,
      trim: true,
      default: '',
      maxlength: 500,
    },
    preparationInstructions: {
      type: String,
      trim: true,
      default: '',
      maxlength: 2000,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

// Prevent claiming external provider confirmation without a real provider booking ID,
// and distinguish clinic-managed confirmation from external provider confirmation.
appointmentSchema.pre('validate', function () {
  if (!this.endDate && this.appointmentDate && this.durationMinutes) {
    this.endDate = new Date(this.appointmentDate.getTime() + this.durationMinutes * 60_000);
  }
  if (this.endDate && this.appointmentDate && this.endDate.getTime() <= this.appointmentDate.getTime()) {
    this.invalidate('endDate', 'endDate must be after appointmentDate');
  }
  if (
    this.confirmationStatus === 'PROVIDER_CONFIRMED' &&
    (!this.externalProviderBookingId || this.externalProviderBookingId.trim().length === 0)
  ) {
    this.invalidate(
      'externalProviderBookingId',
      'A non-empty externalProviderBookingId is required when confirmationStatus is PROVIDER_CONFIRMED'
    );
  }
  if (
    this.status === 'CONFIRMED' &&
    this.confirmationStatus !== 'PROVIDER_CONFIRMED' &&
    this.confirmationStatus !== 'CLINIC_CONFIRMED'
  ) {
    this.invalidate(
      'confirmationStatus',
      'An appointment can only have status CONFIRMED when confirmationStatus is PROVIDER_CONFIRMED or CLINIC_CONFIRMED'
    );
  }
});

appointmentSchema.index({ patientId: 1, appointmentDate: -1 });
appointmentSchema.index({ clinicId: 1, appointmentDate: 1 });
appointmentSchema.index({ doctorId: 1, appointmentDate: 1, endDate: 1, status: 1 });
appointmentSchema.index({ status: 1, confirmationStatus: 1 });
appointmentSchema.index(
  { externalProviderBookingId: 1 },
  {
    unique: true,
    partialFilterExpression: { externalProviderBookingId: { $type: 'string' } },
  }
);
appointmentSchema.index(
  { idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: { idempotencyKey: { $type: 'string' } },
  }
);
// Database-level concurrent booking guard (works on both standalone MongoDB and Atlas replica sets).
appointmentSchema.index(
  { doctorId: 1, appointmentDate: 1 },
  {
    unique: true,
    partialFilterExpression: {
      status: { $in: ['REQUESTED', 'PENDING', 'CONFIRMED', 'RESCHEDULED'] },
    },
  }
);

export const Appointment = model<IAppointment>('Appointment', appointmentSchema);
