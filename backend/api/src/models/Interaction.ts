import { Schema, model, type Document, type Types } from 'mongoose';

export const INTERACTION_DIRECTIONS = ['INBOUND', 'OUTBOUND'] as const;
export type InteractionDirection = (typeof INTERACTION_DIRECTIONS)[number];

export const INTERACTION_OUTCOME_TYPES = [
  'APPOINTMENT_REQUESTED',
  'APPOINTMENT_RESCHEDULED',
  'APPOINTMENT_CANCELLED',
  'QUESTION_FOR_CLINIC',
  'STAFF_HELP_REQUESTED',
  'EMERGENCY_GUIDANCE',
  'HEALTH_UPDATE_RECORDED',
  'MESSAGE_DELIVERED',
  'MESSAGE_NEEDS_CLARIFICATION',
  'FOLLOW_UP_COMPLETED',
] as const;
export type InteractionOutcomeType = (typeof INTERACTION_OUTCOME_TYPES)[number];

export interface InteractionStep {
  at: Date;
  agent: string;
  tool: string;
  ok: boolean;
  label: string;
}

// The structured record of one voice call: what was asked for, what CareLoop did, what came of it.
export interface IInteraction extends Document {
  _id: Types.ObjectId;
  patientId: Types.ObjectId;
  clinicId: Types.ObjectId | null;
  voiceSessionId: string;
  direction: InteractionDirection;
  channel: 'BROWSER_VOICE' | 'PHONE';
  outreachId: Types.ObjectId | null;
  startedAt: Date;
  endedAt: Date;
  durationMs: number;
  turnCount: number;
  language: string;
  agents: string[];
  steps: InteractionStep[];
  outcomes: Array<{ type: InteractionOutcomeType; refId: string | null; label: string }>;
  summary: string;
  // Kept only when the patient has granted the VOICE_RECORDING consent.
  transcript: Array<{ role: 'patient' | 'careloop'; text: string; at: Date }>;
  endReason: string;
  createdAt: Date;
}

const interactionSchema = new Schema<IInteraction>(
  {
    patientId: { type: Schema.Types.ObjectId, ref: 'Patient', required: true },
    clinicId: { type: Schema.Types.ObjectId, ref: 'Clinic', default: null },
    voiceSessionId: { type: String, required: true, unique: true, maxlength: 120 },
    direction: { type: String, enum: INTERACTION_DIRECTIONS, required: true },
    channel: { type: String, enum: ['BROWSER_VOICE', 'PHONE'], default: 'BROWSER_VOICE' },
    outreachId: { type: Schema.Types.ObjectId, ref: 'Outreach', default: null },
    startedAt: { type: Date, required: true },
    endedAt: { type: Date, required: true },
    durationMs: { type: Number, required: true, min: 0 },
    turnCount: { type: Number, required: true, min: 0 },
    language: { type: String, default: 'en', maxlength: 16 },
    agents: [{ type: String, maxlength: 40 }],
    steps: [
      {
        _id: false,
        at: { type: Date, required: true },
        agent: { type: String, required: true, maxlength: 40 },
        tool: { type: String, required: true, maxlength: 60 },
        ok: { type: Boolean, required: true },
        label: { type: String, default: '', maxlength: 200 },
      },
    ],
    outcomes: [
      {
        _id: false,
        type: { type: String, enum: INTERACTION_OUTCOME_TYPES, required: true },
        refId: { type: String, default: null },
        label: { type: String, default: '', maxlength: 240 },
      },
    ],
    summary: { type: String, default: '', maxlength: 600 },
    transcript: [
      {
        _id: false,
        role: { type: String, enum: ['patient', 'careloop'], required: true },
        text: { type: String, required: true, maxlength: 1200 },
        at: { type: Date, required: true },
      },
    ],
    endReason: { type: String, default: '', maxlength: 60 },
  },
  { timestamps: { createdAt: true, updatedAt: false }, versionKey: false }
);

interactionSchema.index({ patientId: 1, startedAt: -1 });
interactionSchema.index({ clinicId: 1, startedAt: -1 });
interactionSchema.index({ startedAt: -1 });

export const Interaction = model<IInteraction>('Interaction', interactionSchema);
