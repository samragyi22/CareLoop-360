import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AppointmentSlip } from '../components/AppointmentSlip';
import { ConfirmModal } from '../components/ConfirmModal';
import { EmptyState } from '../components/EmptyState';
import { ErrorBanner } from '../components/ErrorBanner';
import { Modal } from '../components/Modal';
import { Pagination } from '../components/Pagination';
import {
  getAppointmentStatusLabel,
  getAppointmentStatusTone,
  StatusPill,
} from '../components/StatusPill';
import { Button, PageHeader, Spinner, Tabs } from '../components/ui';
import { getApiErrorMessage } from '../services/api';
import {
  cancelAppointment,
  fetchDoctorSlots,
  fetchPatientAppointments,
  rescheduleAppointment,
} from '../services/patient.service';
import type { AppointmentRecord, PaginationMeta, TimeSlot } from '../services/types';
import { formatClock, formatDayTime, formatLongDay } from '../utils/format';
import { ClinicTimeNote, DayPicker, OpenTimes } from '../components/SlotPicker';

const MODIFIABLE = ['REQUESTED', 'PENDING', 'CONFIRMED', 'RESCHEDULED'];

type Scope = 'upcoming' | 'history';

// A short key to the stamps a patient will meet on each tab.
const STAMP_KEY: Record<Scope, Array<{ status: string; meaning: string }>> = {
  upcoming: [
    { status: 'REQUESTED', meaning: 'You have asked for this time. The clinic has not answered yet.' },
    { status: 'PENDING', meaning: 'The clinic is looking at your request.' },
    { status: 'CONFIRMED', meaning: 'The clinic is expecting you at this time.' },
    { status: 'RESCHEDULED', meaning: 'The visit was moved to a new time.' },
  ],
  history: [
    { status: 'COMPLETED', meaning: 'You were seen at this visit.' },
    { status: 'CANCELLED', meaning: 'The visit was called off.' },
    { status: 'REJECTED', meaning: 'The clinic could not give you this time.' },
    { status: 'NO_SHOW', meaning: 'The clinic noted that you did not come.' },
  ],
};

// The note stored with the last change, said the way the desk would say it.
function changeNote(appt: AppointmentRecord): string | null {
  const note = (appt.statusReason || '').trim();
  if (!note) return null;
  if (note === 'Cancelled by patient') return 'You cancelled this visit.';
  if (note === 'Rescheduled by patient') {
    return appt.status === 'RESCHEDULED' ? 'You moved this visit to this time.' : null;
  }
  if (note === 'Rescheduled by clinic') {
    return appt.status === 'RESCHEDULED' ? 'The clinic moved this visit to this time.' : null;
  }
  return note;
}

export function PatientAppointments() {
  const [scope, setScope] = useState<Scope>('upcoming');
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<AppointmentRecord[]>([]);
  const [pagination, setPagination] = useState<PaginationMeta>({
    page: 1,
    limit: 10,
    total: 0,
    totalPages: 1,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [cancelTarget, setCancelTarget] = useState<AppointmentRecord | null>(null);
  const [cancelLoading, setCancelLoading] = useState(false);

  const [rescheduleTarget, setRescheduleTarget] = useState<AppointmentRecord | null>(null);
  const [newDate, setNewDate] = useState('');
  const [slots, setSlots] = useState<TimeSlot[]>([]);
  const [selectedSlot, setSelectedSlot] = useState<TimeSlot | null>(null);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [rescheduleLoading, setRescheduleLoading] = useState(false);
  // Shown inside the "move" window, where the patient is looking, not on the page behind it.
  const [moveError, setMoveError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchPatientAppointments({ scope, page, limit: 10 });
      setItems(res.items);
      setPagination(res.pagination);
    } catch (err) {
      setError(getApiErrorMessage(err, 'We could not load your appointments.'));
    } finally {
      setLoading(false);
    }
  }, [scope, page]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    // A time chosen on one day must not stay chosen once the day changes.
    setSlots([]);
    setSelectedSlot(null);
    if (!rescheduleTarget || !newDate) return;

    let active = true;
    setLoadingSlots(true);
    setMoveError(null);
    fetchDoctorSlots(rescheduleTarget.doctorId._id, rescheduleTarget.serviceId._id, newDate)
      .then((res) => {
        if (active) setSlots(res.slots);
      })
      .catch((err) => {
        if (active) setMoveError(getApiErrorMessage(err, 'We could not check the open times.'));
      })
      .finally(() => {
        if (active) setLoadingSlots(false);
      });
    return () => {
      active = false;
    };
  }, [rescheduleTarget, newDate]);

  const handleConfirmCancel = async () => {
    if (!cancelTarget) return;
    setCancelLoading(true);
    setError(null);
    try {
      await cancelAppointment(cancelTarget._id, 'Cancelled by patient');
      setCancelTarget(null);
      await loadData();
    } catch (err) {
      // Close the question so the message on the page can be read.
      setCancelTarget(null);
      setError(getApiErrorMessage(err, 'We could not cancel this appointment.'));
    } finally {
      setCancelLoading(false);
    }
  };

  const handleConfirmReschedule = async () => {
    if (!rescheduleTarget || !selectedSlot) return;
    setRescheduleLoading(true);
    setMoveError(null);
    try {
      await rescheduleAppointment(rescheduleTarget._id, {
        appointmentDate: selectedSlot.start,
        timezone: selectedSlot.timezone,
        reason: 'Rescheduled by patient',
      });
      setRescheduleTarget(null);
      await loadData();
    } catch (err) {
      setMoveError(getApiErrorMessage(err, 'We could not move this appointment.'));
    } finally {
      setRescheduleLoading(false);
    }
  };

  const openReschedule = (appt: AppointmentRecord) => {
    setRescheduleTarget(appt);
    setNewDate('');
    setSelectedSlot(null);
    setMoveError(null);
  };

  const closeReschedule = () => {
    setRescheduleTarget(null);
    setMoveError(null);
  };

  const elsewhere = items.find(
    (appt) => formatDayTime(appt.appointmentDate, appt.timezone) !== formatDayTime(appt.appointmentDate)
  );

  return (
    <div>
      <PageHeader
        eyebrow="Your visits"
        title="My appointments"
        lede="Every visit you have asked for, with its time, its doctor and anything to do before you come."
        actions={
          <Link to="/patient/book" className="btn btn-primary">
            Book a visit
          </Link>
        }
      />

      {error && (
        <div className="mb-5">
          <ErrorBanner message={error} onRetry={() => void loadData()} />
        </div>
      )}

      <Tabs
        value={scope}
        onChange={(next) => {
          setScope(next);
          setPage(1);
        }}
        options={[
          { value: 'upcoming', label: 'Upcoming' },
          { value: 'history', label: 'Past' },
        ]}
      />

      {loading ? (
        <Spinner label="Looking up your appointments" />
      ) : items.length === 0 ? (
        !error && (
          <div className="mt-6">
            {scope === 'upcoming' ? (
              <EmptyState
                title="Nothing booked"
                description="You have no visits coming up. Book one here, or call CareLoop from your home page and say who you would like to see."
                action={
                  <Link to="/patient/book" className="btn btn-line">
                    Book a visit
                  </Link>
                }
              />
            ) : (
              <EmptyState
                title="No past visits yet"
                description="Visits you have been to, cancelled or missed are kept here so you can look back at them."
                action={
                  <Button
                    onClick={() => {
                      setScope('upcoming');
                      setPage(1);
                    }}
                  >
                    See upcoming visits
                  </Button>
                }
              />
            )}
          </div>
        )
      ) : (
        <div className="mt-6 grid gap-x-12 gap-y-10 lg:grid-cols-[minmax(0,44rem)_1fr]">
          <div>
            {elsewhere && (
              <ClinicTimeNote
                at={elsewhere.appointmentDate}
                timeZone={elsewhere.timezone}
                className="mb-4"
              />
            )}
            <ul className="space-y-4">
              {items.map((appt) => {
                const canChange = scope === 'upcoming' && MODIFIABLE.includes(appt.status);
                const reason = (appt.reason || '').trim();
                const note = changeNote(appt);
                return (
                  <li key={appt._id}>
                    <AppointmentSlip
                      appointment={appt}
                      showPreparation={scope === 'upcoming'}
                      actions={
                        canChange || reason || note ? (
                          <>
                            {reason && (
                              <p className="w-full text-[0.95rem] text-ink-2">
                                <span className="label mr-2">Reason for the visit</span>
                                {reason}
                              </p>
                            )}
                            {note && <p className="w-full text-sm text-ink-3">{note}</p>}
                            {canChange && (
                              <>
                                <Button small onClick={() => openReschedule(appt)}>
                                  Move to another time
                                </Button>
                                <Button small variant="danger" onClick={() => setCancelTarget(appt)}>
                                  Cancel
                                </Button>
                              </>
                            )}
                          </>
                        ) : undefined
                      }
                    />
                  </li>
                );
              })}
            </ul>
            <div className="mt-5">
              <Pagination pagination={pagination} onPageChange={setPage} />
            </div>
          </div>

          <aside className="max-w-[26rem]">
            <p className="label mb-3">What the stamps mean</p>
            <dl className="space-y-3.5">
              {STAMP_KEY[scope].map(({ status, meaning }) => (
                <div key={status}>
                  <dt>
                    <StatusPill
                      label={getAppointmentStatusLabel(status)}
                      tone={getAppointmentStatusTone(status)}
                    />
                  </dt>
                  <dd className="mt-1 text-[0.95rem] text-ink-2">{meaning}</dd>
                </div>
              ))}
            </dl>
          </aside>
        </div>
      )}

      <ConfirmModal
        open={Boolean(cancelTarget)}
        title="Cancel this visit?"
        message={
          cancelTarget
            ? `Your ${cancelTarget.serviceId?.name ?? 'visit'} with ${cancelTarget.doctorId?.name ?? 'the doctor'} on ${formatLongDay(cancelTarget.appointmentDate, cancelTarget.timezone)} at ${formatClock(cancelTarget.appointmentDate, cancelTarget.timezone)} will be cancelled and the time given back to the clinic. To come in after that you would need to book again.`
            : ''
        }
        confirmLabel="Yes, cancel it"
        tone="danger"
        loading={cancelLoading}
        onConfirm={handleConfirmCancel}
        onClose={() => setCancelTarget(null)}
      />

      <Modal
        open={Boolean(rescheduleTarget)}
        title="Move to another time"
        onClose={closeReschedule}
      >
        {rescheduleTarget && (
          <div>
            <p className="text-ink-2">
              {rescheduleTarget.serviceId?.name ?? 'Your visit'} with {rescheduleTarget.doctorId?.name} at{' '}
              {rescheduleTarget.clinicId?.name}.
            </p>
            <p className="mt-1 text-[0.95rem] text-ink-3">
              At the moment it is on{' '}
              <span className="num whitespace-nowrap text-ink-2">
                {formatDayTime(rescheduleTarget.appointmentDate, rescheduleTarget.timezone)}
              </span>
              .
            </p>

            <h3 className="title mb-2.5 mt-6 text-[1.08rem] text-ink">Which day would suit you?</h3>
            <DayPicker value={newDate} onChange={setNewDate} timeZone={rescheduleTarget.timezone} />

            <h3 className="title mb-2.5 mt-6 text-[1.08rem] text-ink">Open times</h3>
            {moveError && (
              <div className="mb-3">
                <ErrorBanner message={moveError} />
              </div>
            )}
            {!newDate ? (
              <p className="text-ink-3">Choose a day above and the open times will appear here.</p>
            ) : (
              <OpenTimes
                day={newDate}
                doctorName={rescheduleTarget.doctorId?.name}
                loading={loadingSlots}
                slots={slots}
                value={selectedSlot}
                onChange={setSelectedSlot}
                onDayChange={setNewDate}
              />
            )}

            <p className="mt-6 border-t border-dashed border-rule-2 pt-3 text-sm text-ink-3">
              {selectedSlot ? (
                <>
                  Your visit will move to{' '}
                  <span className="num whitespace-nowrap text-ink">
                    {formatDayTime(selectedSlot.start, selectedSlot.timezone)}
                  </span>
                  . The clinic will confirm the new time.
                </>
              ) : (
                'Nothing changes until you choose a time and press the button.'
              )}
            </p>
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <Button variant="quiet" onClick={closeReschedule} disabled={rescheduleLoading}>
                Keep the current time
              </Button>
              <Button
                variant="primary"
                disabled={!selectedSlot}
                loading={rescheduleLoading}
                onClick={handleConfirmReschedule}
              >
                Move my appointment
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
