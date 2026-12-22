import { Schema, model, type Document, type Types } from 'mongoose';

export interface ISlotLock extends Document {
  _id: Types.ObjectId;
  doctorId: Types.ObjectId;
  bucketStartMs: number;
  reservationId: string;
  appointmentId: Types.ObjectId | null;
  createdAt: Date;
}

const slotLockSchema = new Schema<ISlotLock>(
  {
    doctorId: {
      type: Schema.Types.ObjectId,
      ref: 'Doctor',
      required: true,
    },
    bucketStartMs: {
      type: Number,
      required: true,
    },
    reservationId: {
      type: String,
      required: true,
      index: true,
    },
    appointmentId: {
      type: Schema.Types.ObjectId,
      ref: 'Appointment',
      default: null,
    },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
    versionKey: false,
  }
);

// Guarantees two overlapping appointments (even with different start timestamps or durations)
// can NEVER simultaneously hold any shared 5-minute bucket on either standalone MongoDB or Atlas.
slotLockSchema.index({ doctorId: 1, bucketStartMs: 1 }, { unique: true });
slotLockSchema.index({ appointmentId: 1 }, { sparse: true });

export const SlotLock = model<ISlotLock>('SlotLock', slotLockSchema);
