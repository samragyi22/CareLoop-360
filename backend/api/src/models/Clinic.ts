import { Schema, model, type Document, type Types } from 'mongoose';

export const CLINIC_VERIFICATION_STATUSES = [
  'PENDING',
  'VERIFIED',
  'REJECTED',
  'SUSPENDED',
] as const;
export type ClinicVerificationStatus = (typeof CLINIC_VERIFICATION_STATUSES)[number];

export interface IClinic extends Document {
  _id: Types.ObjectId;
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
  createdAt: Date;
  updatedAt: Date;
}

const clinicSchema = new Schema<IClinic>(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 160,
    },
    address: {
      street: { type: String, required: true, trim: true, maxlength: 200 },
      city: { type: String, required: true, trim: true, maxlength: 100 },
      state: { type: String, required: true, trim: true, maxlength: 100 },
      postalCode: { type: String, required: true, trim: true, maxlength: 24 },
      country: { type: String, required: true, trim: true, maxlength: 100 },
    },
    contactDetails: {
      phone: {
        type: String,
        required: true,
        trim: true,
        match: [/^\+?[0-9\s\-()]{7,20}$/, 'Invalid clinic phone number'],
      },
      email: {
        type: String,
        required: true,
        trim: true,
        lowercase: true,
        match: [/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Invalid clinic email'],
      },
      website: {
        type: String,
        trim: true,
        maxlength: 256,
      },
    },
    verificationStatus: {
      type: String,
      enum: CLINIC_VERIFICATION_STATUSES,
      required: true,
      default: 'PENDING',
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

clinicSchema.index({ verificationStatus: 1, name: 1 });

export const Clinic = model<IClinic>('Clinic', clinicSchema);
