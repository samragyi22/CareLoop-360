import { Schema, model, type Document, type Types } from 'mongoose';

export interface IDoctor extends Document {
  _id: Types.ObjectId;
  name: string;
  clinicId: Types.ObjectId;
  specialty: string;
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const doctorSchema = new Schema<IDoctor>(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 120,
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

doctorSchema.index({ clinicId: 1, active: 1 });
doctorSchema.index({ specialty: 1, active: 1 });

export const Doctor = model<IDoctor>('Doctor', doctorSchema);
