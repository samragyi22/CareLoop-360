import { Schema, model, type Document, type Types } from 'mongoose';

export interface ICommunicationPreferences {
  voiceCalls: boolean;
  sms: boolean;
  email: boolean;
  preferredCallWindow?: {
    start: string;
    end: string;
  };
}

export interface IPatient extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  preferredLanguage: string;
  timezone: string;
  communicationPreferences: ICommunicationPreferences;
  createdAt: Date;
  updatedAt: Date;
}

const patientSchema = new Schema<IPatient>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      unique: true,
    },
    preferredLanguage: {
      type: String,
      required: true,
      trim: true,
      default: 'en',
      minlength: 2,
      maxlength: 16,
    },
    timezone: {
      type: String,
      required: true,
      trim: true,
      default: 'UTC',
      maxlength: 64,
    },
    communicationPreferences: {
      voiceCalls: { type: Boolean, default: true },
      sms: { type: Boolean, default: false },
      email: { type: Boolean, default: true },
      preferredCallWindow: {
        start: {
          type: String,
          match: [/^\d{2}:\d{2}$/, 'Call window start must be HH:MM'],
        },
        end: {
          type: String,
          match: [/^\d{2}:\d{2}$/, 'Call window end must be HH:MM'],
        },
      },
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

export const Patient = model<IPatient>('Patient', patientSchema);
