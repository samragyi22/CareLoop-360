import { Schema, model, type Document, type Types } from 'mongoose';

export interface IAvailability extends Document {
  _id: Types.ObjectId;
  clinicId: Types.ObjectId;
  doctorId: Types.ObjectId;
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  slotDurationMinutes: number;
  timezone: string;
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const TIME_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;

function timeToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

const availabilitySchema = new Schema<IAvailability>(
  {
    clinicId: {
      type: Schema.Types.ObjectId,
      ref: 'Clinic',
      required: true,
    },
    doctorId: {
      type: Schema.Types.ObjectId,
      ref: 'Doctor',
      required: true,
    },
    dayOfWeek: {
      type: Number,
      required: true,
      min: 0,
      max: 6,
    },
    startTime: {
      type: String,
      required: true,
      trim: true,
      match: [TIME_REGEX, 'startTime must be in HH:MM 24-hour format'],
    },
    endTime: {
      type: String,
      required: true,
      trim: true,
      match: [TIME_REGEX, 'endTime must be in HH:MM 24-hour format'],
    },
    slotDurationMinutes: {
      type: Number,
      required: true,
      min: 5,
      max: 240,
      default: 30,
    },
    timezone: {
      type: String,
      required: true,
      trim: true,
      default: 'UTC',
      maxlength: 64,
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

availabilitySchema.pre('validate', function () {
  if (TIME_REGEX.test(this.startTime) && TIME_REGEX.test(this.endTime)) {
    const start = timeToMinutes(this.startTime);
    const end = timeToMinutes(this.endTime);
    if (end <= start) {
      this.invalidate('endTime', 'endTime must be later than startTime');
    } else if (end - start < this.slotDurationMinutes) {
      this.invalidate(
        'slotDurationMinutes',
        'Availability window must be at least as long as slotDurationMinutes'
      );
    }
  }
});

availabilitySchema.index({ clinicId: 1, doctorId: 1, dayOfWeek: 1, active: 1 });

export const Availability = model<IAvailability>('Availability', availabilitySchema);
