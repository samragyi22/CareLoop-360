import { Schema, model, type Document, type Types } from 'mongoose';

// A call CareLoop places to a patient on the clinic's behalf.
export const OUTREACH_KINDS = [
  'INSTRUCTION',
  'DOCTOR_REPLY',
  'FOLLOW_UP',
  'APPOINTMENT_REMINDER',
] as const;
export type OutreachKind = (typeof OUTREACH_KINDS)[number];

export const OUTREACH_CATEGORIES = [
  'CLINIC_VISIT',
  'APPOINTMENT_UPDATE',
  'PREPARATION',
  'MEDICATION',
  'GENERAL',
] as const;
export type OutreachCategory = (typeof OUTREACH_CATEGORIES)[number];

export const OUTREACH_STATUSES = [
  'SCHEDULED', // waiting for its time
  'DUE', // ringing: the patient can answer now
  'ACKNOWLEDGED', // delivered, patient said they understood
  'COMPLETED', // follow-up answers collected
  'NEEDS_CLARIFICATION', // delivered, patient had a question that went back to the clinic
  'MISSED', // never answered before it expired
  'CANCELLED',
] as const;
export type OutreachStatus = (typeof OUTREACH_STATUSES)[number];

export const OPEN_OUTREACH_STATUSES: OutreachStatus[] = ['SCHEDULED', 'DUE'];

export const OUTREACH_ATTEMPT_OUTCOMES = [
  'ANSWERED',
  'DECLINED',
  'WRONG_PERSON',
  'DISCONNECTED',
  // Phone calls only
  'NO_ANSWER',
  'BUSY',
  'FAILED',
] as const;
export type OutreachAttemptOutcome = (typeof OUTREACH_ATTEMPT_OUTCOMES)[number];

export const COMPREHENSION_RESULTS = ['NOT_CHECKED', 'UNDERSTOOD', 'CONFUSED'] as const;
export type ComprehensionResult = (typeof COMPREHENSION_RESULTS)[number];

export interface IOutreach extends Document {
  _id: Types.ObjectId;
  patientId: Types.ObjectId;
  clinicId: Types.ObjectId;
  doctorId: Types.ObjectId | null;
  createdByUserId: Types.ObjectId | null;
  kind: OutreachKind;
  category: OutreachCategory;
  // Read to the patient word for word. Only clinic staff can write it.
  message: string;
  questions: string[];
  scheduledFor: Date;
  expiresAt: Date;
  status: OutreachStatus;
  attempts: Array<{ at: Date; outcome: OutreachAttemptOutcome; voiceSessionId: string | null }>;
  deliveredAt: Date | null;
  comprehension: ComprehensionResult;
  patientResponse: string;
  appointmentId: Types.ObjectId | null;
  sourceEscalationId: Types.ObjectId | null;
  resultEscalationId: Types.ObjectId | null;
  healthUpdateId: Types.ObjectId | null;
  shareWithCaregiver: boolean;
  // How many times the patient's phone has been rung for this, and the last time.
  phoneAttempts: number;
  lastPhoneAttemptAt: Date | null;
  lastCallSid: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const outreachSchema = new Schema<IOutreach>(
  {
    patientId: { type: Schema.Types.ObjectId, ref: 'Patient', required: true },
    clinicId: { type: Schema.Types.ObjectId, ref: 'Clinic', required: true },
    doctorId: { type: Schema.Types.ObjectId, ref: 'Doctor', default: null },
    createdByUserId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    kind: { type: String, enum: OUTREACH_KINDS, required: true },
    category: { type: String, enum: OUTREACH_CATEGORIES, required: true, default: 'GENERAL' },
    message: { type: String, trim: true, default: '', maxlength: 1000 },
    questions: {
      type: [{ type: String, trim: true, maxlength: 240 }],
      default: [],
      validate: [(v: string[]) => v.length <= 5, 'A follow-up can ask at most 5 questions'],
    },
    scheduledFor: { type: Date, required: true },
    expiresAt: { type: Date, required: true },
    status: { type: String, enum: OUTREACH_STATUSES, required: true, default: 'SCHEDULED' },
    attempts: [
      {
        _id: false,
        at: { type: Date, required: true },
        outcome: { type: String, enum: OUTREACH_ATTEMPT_OUTCOMES, required: true },
        voiceSessionId: { type: String, default: null },
      },
    ],
    deliveredAt: { type: Date, default: null },
    comprehension: { type: String, enum: COMPREHENSION_RESULTS, default: 'NOT_CHECKED' },
    patientResponse: { type: String, trim: true, default: '', maxlength: 800 },
    appointmentId: { type: Schema.Types.ObjectId, ref: 'Appointment', default: null },
    sourceEscalationId: { type: Schema.Types.ObjectId, ref: 'Escalation', default: null },
    resultEscalationId: { type: Schema.Types.ObjectId, ref: 'Escalation', default: null },
    healthUpdateId: { type: Schema.Types.ObjectId, ref: 'HealthUpdate', default: null },
    shareWithCaregiver: { type: Boolean, default: false },
    phoneAttempts: { type: Number, default: 0, min: 0 },
    lastPhoneAttemptAt: { type: Date, default: null },
    lastCallSid: { type: String, default: null, maxlength: 64 },
  },
  { timestamps: true, versionKey: false }
);

outreachSchema.pre('validate', function () {
  if (this.kind === 'FOLLOW_UP') {
    if (this.questions.length === 0) {
      this.invalidate('questions', 'A follow-up call needs at least one question');
    }
  } else if (!this.message || this.message.trim().length < 4) {
    this.invalidate('message', 'A message of at least 4 characters is required');
  }
  if (this.expiresAt && this.scheduledFor && this.expiresAt <= this.scheduledFor) {
    this.invalidate('expiresAt', 'expiresAt must be after scheduledFor');
  }
});

outreachSchema.index({ patientId: 1, status: 1, scheduledFor: 1 });
outreachSchema.index({ clinicId: 1, status: 1, scheduledFor: -1 });
outreachSchema.index({ status: 1, scheduledFor: 1 });
outreachSchema.index({ status: 1, expiresAt: 1 });
outreachSchema.index({ lastCallSid: 1 }, { sparse: true });
// One automatic reminder per appointment.
outreachSchema.index(
  { appointmentId: 1, kind: 1 },
  { unique: true, partialFilterExpression: { kind: 'APPOINTMENT_REMINDER' } }
);

export const Outreach = model<IOutreach>('Outreach', outreachSchema);
