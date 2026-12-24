import type { ReactNode } from 'react';
import type { AppointmentRecord } from '../services/types';
import { formatClock, formatRelativeDay } from '../utils/format';
import { getAppointmentStatusLabel, getAppointmentStatusTone, StatusPill } from './StatusPill';

// An appointment drawn as the token slip a clinic hands over: time on the stub, details beside it.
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
    <article className="slip flex" style={{ ['--tear' as string]: '6.6rem' }}>
      <div className="flex w-[6.6rem] shrink-0 flex-col items-center justify-center px-2 py-5 text-center">
        <span className="label">{formatRelativeDay(appointment.appointmentDate, timezone)}</span>
        <span className="num mt-1.5 text-[1.45rem] font-medium leading-none text-ink">
          {formatClock(appointment.appointmentDate, timezone).replace(/\s?(am|pm)/, '')}
        </span>
        <span className="label mt-1">
          {formatClock(appointment.appointmentDate, timezone).slice(-2)}
        </span>
      </div>
      <div className="slip-tear min-w-0 flex-1 px-5 py-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="title text-[1.18rem] text-ink">{appointment.serviceId?.name ?? 'Appointment'}</h3>
            <p className="text-ink-2">
              {appointment.doctorId?.name}
              {appointment.doctorId?.specialty ? `, ${appointment.doctorId.specialty}` : ''}
            </p>
            <p className="text-sm text-ink-3">{appointment.clinicId?.name}</p>
          </div>
          <StatusPill
            label={getAppointmentStatusLabel(appointment.status)}
            tone={getAppointmentStatusTone(appointment.status)}
          />
        </div>
        {unconfirmed && (
          <p className="mt-2 text-sm text-haldi">The clinic has not confirmed this time yet.</p>
        )}
        {showPreparation && preparation && (
          <p className="mt-3 border-t border-dashed border-rule-2 pt-2.5 text-[0.95rem] text-ink-2">
            <span className="label mr-2">Before you come</span>
            {preparation}
          </p>
        )}
        {actions && <div className="mt-3 flex flex-wrap gap-2">{actions}</div>}
      </div>
    </article>
  );
}
