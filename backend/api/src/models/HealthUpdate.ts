import { Schema, model, type Document, type Types } from 'mongoose';

export const HEALTH_UPDATE_SOURCES = ['VOICE_CALL', 'FOLLOW_UP_CALL', 'CLINIC_NOTE'] as const;
export type HealthUpdateSource = (typeof HEALTH_UPDATE_SOURCES)[number];

export const SYMPTOM_SEVERITIES = ['MILD', 'MODERATE', 'SEVERE', 'UNSPECIFIED'] as const;
export type SymptomSeverity = (typeof SYMPTOM_SEVERITIES)[number];

export interface IHealthUpdate extends Document {
  _id: Types.ObjectId;
  patientId: Types.ObjectId;
  clinicId: Types.ObjectId | null;
  source: HealthUpdateSource;
  // What the patient reported, in their words. Never a diagnosis.
  summary: string;
  symptoms: Array<{ name: string; severity: SymptomSeverity; duration: string }>;
  answers: Array<{ question: string; answer: string }>;
  flagged: boolean;
  voiceSessionId: string | null;
  outreachId: Types.ObjectId | null;
  recordedByUserId: Types.ObjectId | null;
  reviewedAt: Date | null;
  reviewedByUserId: Types.ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
}

const healthUpdateSchema = new Schema<IHealthUpdate>(
  {
    patientId: { type: Schema.Types.ObjectId, ref: 'Patient', required: true },
    clinicId: { type: Schema.Types.ObjectId, ref: 'Clinic', default: null },
    source: { type: String, enum: HEALTH_UPDATE_SOURCES, required: true },
    summary: { type: String, required: true, trim: true, minlength: 2, maxlength: 800 },
    symptoms: [
      {
        _id: false,
        name: { type: String, required: true, trim: true, maxlength: 80 },
        severity: { type: String, enum: SYMPTOM_SEVERITIES, default: 'UNSPECIFIED' },
        duration: { type: String, trim: true, default: '', maxlength: 80 },
      },
    ],
    answers: [
      {
        _id: false,
        question: { type: String, required: true, trim: true, maxlength: 240 },
        answer: { type: String, required: true, trim: true, maxlength: 600 },
      },
    ],
    flagged: { type: Boolean, default: false },
    voiceSessionId: { type: String, trim: true, default: null, maxlength: 120 },
    outreachId: { type: Schema.Types.ObjectId, ref: 'Outreach', default: null },
    recordedByUserId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    reviewedAt: { type: Date, default: null },
    reviewedByUserId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true, versionKey: false }
);

healthUpdateSchema.index({ patientId: 1, createdAt: -1 });
healthUpdateSchema.index({ clinicId: 1, reviewedAt: 1, createdAt: -1 });

export const HealthUpdate = model<IHealthUpdate>('HealthUpdate', healthUpdateSchema);
