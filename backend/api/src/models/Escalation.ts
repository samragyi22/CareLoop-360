import { Schema, model, type Document, type Types } from 'mongoose';

export const ESCALATION_CATEGORIES = [
  'CLINICAL_QUESTION',
  'URGENT_SYMPTOMS',
  'EMERGENCY',
  'STAFF_REQUEST',
  'MISSING_INFO',
  'BOOKING_ISSUE',
] as const;
export type EscalationCategory = (typeof ESCALATION_CATEGORIES)[number];

export const ESCALATION_URGENCIES = ['LOW', 'MEDIUM', 'HIGH', 'EMERGENCY'] as const;
export type EscalationUrgency = (typeof ESCALATION_URGENCIES)[number];

export const ESCALATION_STATUSES = ['OPEN', 'ACKNOWLEDGED', 'RESOLVED'] as const;
export type EscalationStatus = (typeof ESCALATION_STATUSES)[number];

export interface IEscalation extends Document {
  _id: Types.ObjectId;
  patientId: Types.ObjectId;
  clinicId: Types.ObjectId | null;
  voiceSessionId: string | null;
  reasonCategory: EscalationCategory;
  urgency: EscalationUrgency;
  summary: string;
  // What the patient actually asked, so a clinician can answer it.
  patientQuestion: string;
  status: EscalationStatus;
  acknowledgedByUserId: Types.ObjectId | null;
  resolvedAt: Date | null;
  // The clinician's reply, and the call that reads it to the patient.
  response: string;
  respondedByUserId: Types.ObjectId | null;
  respondedAt: Date | null;
  responseOutreachId: Types.ObjectId | null;
  // Set when the question came up while CareLoop was delivering a clinic message.
  sourceOutreachId: Types.ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
}

const escalationSchema = new Schema<IEscalation>(
  {
    patientId: {
      type: Schema.Types.ObjectId,
      ref: 'Patient',
      required: true,
    },
    clinicId: {
      type: Schema.Types.ObjectId,
      ref: 'Clinic',
      default: null,
    },
    voiceSessionId: {
      type: String,
      trim: true,
      default: null,
      maxlength: 120,
    },
    reasonCategory: {
      type: String,
      enum: ESCALATION_CATEGORIES,
      required: true,
    },
    urgency: {
      type: String,
      enum: ESCALATION_URGENCIES,
      required: true,
      default: 'MEDIUM',
    },
    summary: {
      type: String,
      required: true,
      trim: true,
      minlength: 4,
      maxlength: 500,
    },
    patientQuestion: {
      type: String,
      trim: true,
      default: '',
      maxlength: 800,
    },
    status: {
      type: String,
      enum: ESCALATION_STATUSES,
      required: true,
      default: 'OPEN',
    },
    response: {
      type: String,
      trim: true,
      default: '',
      maxlength: 1000,
    },
    respondedByUserId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    respondedAt: {
      type: Date,
      default: null,
    },
    responseOutreachId: {
      type: Schema.Types.ObjectId,
      ref: 'Outreach',
      default: null,
    },
    sourceOutreachId: {
      type: Schema.Types.ObjectId,
      ref: 'Outreach',
      default: null,
    },
    acknowledgedByUserId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    resolvedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

escalationSchema.index({ clinicId: 1, status: 1, createdAt: -1 });
escalationSchema.index({ patientId: 1, createdAt: -1 });
escalationSchema.index({ urgency: 1, status: 1 });

export const Escalation = model<IEscalation>('Escalation', escalationSchema);
