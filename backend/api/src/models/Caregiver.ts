import { Schema, model, type Document, type Types } from 'mongoose';

export const CAREGIVER_STATUSES = ['AUTHORIZED', 'REVOKED'] as const;
export type CaregiverStatus = (typeof CAREGIVER_STATUSES)[number];

// Someone the patient has authorized the clinic to keep informed. Only the patient can add or
// revoke one, and each change is audit-logged.
export interface ICaregiver extends Document {
  _id: Types.ObjectId;
  patientId: Types.ObjectId;
  name: string;
  relationship: string;
  phone: string;
  canReceiveUpdates: boolean;
  canManageAppointments: boolean;
  status: CaregiverStatus;
  authorizedAt: Date;
  revokedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const caregiverSchema = new Schema<ICaregiver>(
  {
    patientId: { type: Schema.Types.ObjectId, ref: 'Patient', required: true },
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 120 },
    relationship: { type: String, required: true, trim: true, minlength: 2, maxlength: 60 },
    phone: {
      type: String,
      required: true,
      trim: true,
      match: [/^\+?[0-9\s\-()]{7,20}$/, 'Invalid phone number'],
    },
    canReceiveUpdates: { type: Boolean, default: true },
    canManageAppointments: { type: Boolean, default: false },
    status: { type: String, enum: CAREGIVER_STATUSES, required: true, default: 'AUTHORIZED' },
    authorizedAt: { type: Date, required: true, default: Date.now },
    revokedAt: { type: Date, default: null },
  },
  { timestamps: true, versionKey: false }
);

caregiverSchema.index({ patientId: 1, status: 1 });

export const Caregiver = model<ICaregiver>('Caregiver', caregiverSchema);
