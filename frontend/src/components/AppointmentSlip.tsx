import type { ReactNode } from 'react';
import type { AppointmentRecord } from '../services/types';
import { formatClock, formatRelativeDay } from '../utils/format';
import { getAppointmentStatusLabel, getAppointmentStatusTone, StatusPill } from './StatusPill';

// When a visit is, set large enough to read across a room. Shared by every card that shows a visit.
export function SlipTime({ at, timezone }: { at: string; timezone: string }) {
  const clock = formatClock(at, timezone);
  return (
    <div className="slip-time">
      <span className="text-[0.925rem] font-semibold leading-tight">{formatRelativeDay(at, timezone)}</span>
      <span className="display num mt-1.5 text-[1.7rem]">{clock.replace(/\s?(am|pm)/, '')}</span>
      <span className="mt-1 text-[0.925rem] font-semibold leading-tight">{clock.slice(-2)}</span>
    </div>
  );
}

// An appointment on one card: when on the left, what and with whom beside it.
export function AppointmentSlip({
  appointment,
  actions,
  showPreparation = true,
}: {
  appointment: AppointmentRecord;
  actions?: ReactNode;
  showPreparation?: boolean;
}) {
  const { timezone } = appointment;
  const preparation = (appointment.preparationInstructions || '').trim();
  const unconfirmed = appointment.status === 'REQUESTED' || appointment.status === 'PENDING';
  return (
    <article className="slip">
      <SlipTime at={appointment.appointmentDate} timezone={timezone} />
      <div className="min-w-0 flex-1 px-5 py-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="title text-[1.2rem] text-ink">{appointment.serviceId?.name ?? 'Appointment'}</h3>
            <p className="mt-0.5 text-ink-2">
              {appointment.doctorId?.name}
              {appointment.doctorId?.specialty ? `, ${appointment.doctorId.specialty}` : ''}
            </p>
            <p className="text-[0.95rem] text-ink-3">{appointment.clinicId?.name}</p>
          </div>
          <StatusPill
            label={getAppointmentStatusLabel(appointment.status)}
            tone={getAppointmentStatusTone(appointment.status)}
          />
        </div>
        {unconfirmed && (
          <p className="mt-2 text-[0.95rem] text-wait">The clinic has not confirmed this time yet.</p>
        )}
        {showPreparation && preparation && (
          <p className="mt-3 border-t border-rule pt-3 text-ink-2">
            <span className="mr-2 font-semibold text-ink">Before you come</span>
            {preparation}
          </p>
        )}
        {actions && <div className="mt-3 flex flex-wrap gap-2">{actions}</div>}
      </div>
    </article>
  );
}
