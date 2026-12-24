import { Schema, model, type Document, type Types } from 'mongoose';

export const TASK_STATUSES = ['OPEN', 'DONE'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

// A follow-up job for clinic staff, usually raised from the queue or a patient's chart.
export interface ITask extends Document {
  _id: Types.ObjectId;
  clinicId: Types.ObjectId;
  patientId: Types.ObjectId | null;
  title: string;
  note: string;
  dueAt: Date | null;
  status: TaskStatus;
  assignedToUserId: Types.ObjectId | null;
  createdByUserId: Types.ObjectId;
  completedAt: Date | null;
  completedByUserId: Types.ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
}

const taskSchema = new Schema<ITask>(
  {
    clinicId: { type: Schema.Types.ObjectId, ref: 'Clinic', required: true },
    patientId: { type: Schema.Types.ObjectId, ref: 'Patient', default: null },
    title: { type: String, required: true, trim: true, minlength: 3, maxlength: 160 },
    note: { type: String, trim: true, default: '', maxlength: 600 },
    dueAt: { type: Date, default: null },
    status: { type: String, enum: TASK_STATUSES, required: true, default: 'OPEN' },
    assignedToUserId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    createdByUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    completedAt: { type: Date, default: null },
    completedByUserId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true, versionKey: false }
);

taskSchema.index({ clinicId: 1, status: 1, dueAt: 1 });
taskSchema.index({ patientId: 1, createdAt: -1 });

export const Task = model<ITask>('Task', taskSchema);
