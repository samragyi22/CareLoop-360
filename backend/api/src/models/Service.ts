import { Schema, model, type Document, type Types } from 'mongoose';

export interface IService extends Document {
  _id: Types.ObjectId;
  name: string;
  description: string;
  clinicId: Types.ObjectId;
  specialty: string;
  durationMinutes: number;
  preparationInstructions: string;
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const serviceSchema = new Schema<IService>(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 140,
    },
    description: {
      type: String,
      trim: true,
      default: '',
      maxlength: 1000,
    },
    clinicId: {
      type: Schema.Types.ObjectId,
      ref: 'Clinic',
      required: true,
    },
    specialty: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 120,
    },
    durationMinutes: {
      type: Number,
      required: true,
      min: 5,
      max: 480,
    },
    preparationInstructions: {
      type: String,
      trim: true,
      default: '',
      maxlength: 2000,
    },
    active: {
      type: Boolean,
      required: true,
      default: true,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

serviceSchema.index({ clinicId: 1, active: 1 });
serviceSchema.index({ specialty: 1, active: 1 });

export const Service = model<IService>('Service', serviceSchema);
