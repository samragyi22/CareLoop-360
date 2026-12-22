import { Schema, model, type Document, type Types } from 'mongoose';

export const CONSENT_PURPOSES = [
  'APPOINTMENT_REMINDERS',
  'FOLLOW_UP_CALLS',
  'VOICE_RECORDING',
  'PREPARATION_INSTRUCTIONS',
  'ADMINISTRATIVE_UPDATES',
] as const;
export type ConsentPurpose = (typeof CONSENT_PURPOSES)[number];

export const CONSENT_STATUSES = ['GRANTED', 'REVOKED', 'PENDING'] as const;
export type ConsentStatus = (typeof CONSENT_STATUSES)[number];

export const COMMUNICATION_CHANNELS = [
  'VOICE_CALL',
  'BROWSER_VOICE',
  'SMS',
  'EMAIL',
] as const;
export type CommunicationChannel = (typeof COMMUNICATION_CHANNELS)[number];

export interface IConsent extends Document {
  _id: Types.ObjectId;
  patientId: Types.ObjectId;
  consentPurpose: ConsentPurpose;
  status: ConsentStatus;
  communicationChannel: CommunicationChannel;
  grantedAt: Date | null;
  revokedAt: Date | null;
}

const consentSchema = new Schema<IConsent>(
  {
    patientId: {
      type: Schema.Types.ObjectId,
      ref: 'Patient',
      required: true,
    },
    consentPurpose: {
      type: String,
      enum: CONSENT_PURPOSES,
      required: true,
    },
    status: {
      type: String,
      enum: CONSENT_STATUSES,
      required: true,
      default: 'PENDING',
    },
    communicationChannel: {
      type: String,
      enum: COMMUNICATION_CHANNELS,
      required: true,
    },
    grantedAt: {
      type: Date,
      default: null,
    },
    revokedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: false,
    versionKey: false,
  }
);

consentSchema.pre('validate', function () {
  if (this.status === 'GRANTED' && !this.grantedAt) {
    this.invalidate('grantedAt', 'grantedAt timestamp is required when consent status is GRANTED');
  }
  if (this.status === 'REVOKED' && !this.revokedAt) {
    this.invalidate('revokedAt', 'revokedAt timestamp is required when consent status is REVOKED');
  }
});

consentSchema.index({ patientId: 1, consentPurpose: 1, communicationChannel: 1 });
consentSchema.index({ status: 1 });

export const Consent = model<IConsent>('Consent', consentSchema);
