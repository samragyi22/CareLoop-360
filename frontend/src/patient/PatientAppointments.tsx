import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ConfirmModal } from '../components/ConfirmModal';
import { EmptyState } from '../components/EmptyState';
import { ErrorBanner } from '../components/ErrorBanner';
import { Modal } from '../components/Modal';
import { Pagination } from '../components/Pagination';
import {
  getAppointmentStatusTone,
  getConfirmationLabel,
  StatusPill,
} from '../components/StatusPill';
import { getApiErrorMessage } from '../services/api';
import {
  cancelAppointment,
  fetchDoctorSlots,
  fetchPatientAppointments,
  rescheduleAppointment,
} from '../services/patient.service';
import type { AppointmentRecord, PaginationMeta, TimeSlot } from '../services/types';

const MODIFIABLE = ['REQUESTED', 'PENDING', 'CONFIRMED', 'RESCHEDULED'];

export function PatientAppointments() {
  const [scope, setScope] = useState<'upcoming' | 'history' | 'all'>('upcoming');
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

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchPatientAppointments({ scope, page, limit: 10 });
      setItems(res.items);
      setPagination(res.pagination);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to load appointments.'));
    } finally {
      setLoading(false);
    }
  }, [scope, page]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    if (!rescheduleTarget || !newDate) {
      setSlots([]);
      setSelectedSlot(null);
      return;
    }
    let active = true;
    setLoadingSlots(true);
    fetchDoctorSlots(rescheduleTarget.doctorId._id, rescheduleTarget.serviceId._id, newDate)
      .then((res) => {
        if (active) setSlots(res.slots);
      })
      .catch((err) => {
        if (active) setError(getApiErrorMessage(err, 'Unable to load available slots.'));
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
      setError(getApiErrorMessage(err, 'Unable to cancel appointment.'));
    } finally {
      setCancelLoading(false);
    }
  };

  const handleConfirmReschedule = async () => {
    if (!rescheduleTarget || !selectedSlot) return;
    setRescheduleLoading(true);
    setError(null);
    try {
      await rescheduleAppointment(rescheduleTarget._id, {
        appointmentDate: selectedSlot.start,
        timezone: selectedSlot.timezone,
        reason: 'Rescheduled by patient',
      });
      setRescheduleTarget(null);
      await loadData();
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to reschedule appointment.'));
    } finally {
      setRescheduleLoading(false);
    }
  };

  const openReschedule = (appt: AppointmentRecord) => {
    setRescheduleTarget(appt);
    setNewDate(new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10));
    setSelectedSlot(null);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Appointments</h1>
          <p className="mt-1 text-sm text-slate-600">
            Track statuses, view preparation instructions, reschedule, or cancel requests.
          </p>
        </div>
        <Link
          to="/patient/book"
          className="inline-flex justify-center rounded-lg bg-teal-700 px-4 py-2 text-sm font-medium text-white hover:bg-teal-800"
        >
          Request Appointment
        </Link>
      </div>

      <div className="inline-flex rounded-lg border border-slate-200 bg-white p-1">
        {(['upcoming', 'history', 'all'] as const).map((tab) => (
          <button
            key={tab}
            type="button"
            onClick={() => {
              setScope(tab);
              setPage(1);
            }}
            className={`rounded-md px-3.5 py-1.5 text-sm font-medium capitalize transition ${
              scope === tab ? 'bg-teal-700 text-white' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {tab}
          </button>
        ))}
      </div>

      {error && <ErrorBanner message={error} onRetry={loadData} />}

      {loading ? (
        <div className="space-y-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-28 animate-pulse rounded-xl border border-slate-200 bg-white" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          title={`No ${scope === 'all' ? '' : scope + ' '}appointments found`}
          description="Appointments requested through CareLoop will appear here."
        />
      ) : (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <ul className="divide-y divide-slate-200">
            {items.map((appt) => (
              <li key={appt._id} className="space-y-3 p-5">
                <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-base font-semibold text-slate-900">
                        {appt.serviceId?.name ?? 'Service'}
                      </h2>
                      <StatusPill
                        label={appt.status}
                        tone={getAppointmentStatusTone(appt.status)}
                      />
                      <StatusPill
                        label={getConfirmationLabel(appt.confirmationStatus)}
                        tone={
                          appt.confirmationStatus === 'PROVIDER_CONFIRMED'
                            ? 'ok'
                            : appt.confirmationStatus === 'CLINIC_CONFIRMED'
                              ? 'info'
                              : 'neutral'
                        }
                      />
                    </div>
                    <p className="text-sm text-slate-600">
                      {appt.clinicId?.name} &middot; {appt.doctorId?.name} (
                      {appt.doctorId?.specialty})
                    </p>
                    <p className="text-xs text-slate-500">
                      {new Date(appt.appointmentDate).toLocaleString()} ({appt.timezone}) &middot;{' '}
                      {appt.durationMinutes} min
                    </p>
                    {appt.reason && (
                      <p className="text-xs text-slate-600">Reason: {appt.reason}</p>
                    )}
                    {appt.statusReason && (
                      <p className="text-xs text-slate-500">Note: {appt.statusReason}</p>
                    )}
                  </div>

                  {MODIFIABLE.includes(appt.status) && (
                    <div className="flex shrink-0 items-center gap-2">
                      <button
                        type="button"
                        onClick={() => openReschedule(appt)}
                        className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                      >
                        Reschedule
                      </button>
                      <button
                        type="button"
                        onClick={() => setCancelTarget(appt)}
                        className="rounded-lg border border-red-200 px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50"
                      >
                        Cancel
                      </button>
                    </div>
                  )}
                </div>

                {appt.preparationInstructions && (
                  <div className="rounded-lg border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-900">
                    <span className="font-semibold">Preparation instructions: </span>
                    {appt.preparationInstructions}
                  </div>
                )}
              </li>
            ))}
          </ul>
          <Pagination pagination={pagination} onPageChange={setPage} />
        </div>
      )}

      <ConfirmModal
        open={Boolean(cancelTarget)}
        title="Cancel appointment"
        message={
          cancelTarget
            ? `Are you sure you want to cancel your ${cancelTarget.serviceId?.name} appointment on ${new Date(cancelTarget.appointmentDate).toLocaleString()}?`
            : ''
        }
        confirmLabel="Yes, cancel appointment"
        tone="danger"
        loading={cancelLoading}
        onConfirm={handleConfirmCancel}
        onClose={() => setCancelTarget(null)}
      />

      <Modal
        open={Boolean(rescheduleTarget)}
        title="Reschedule Appointment"
        onClose={() => setRescheduleTarget(null)}
      >
        {rescheduleTarget && (
          <div className="space-y-4">
            <p className="text-sm text-slate-600">
              {rescheduleTarget.serviceId?.name} with {rescheduleTarget.doctorId?.name} at{' '}
              {rescheduleTarget.clinicId?.name}.
            </p>
            <div>
              <label htmlFor="resched-date" className="block text-sm font-medium text-slate-700">
                New Date
              </label>
              <input
                id="resched-date"
                type="date"
                min={new Date().toISOString().slice(0, 10)}
                value={newDate}
                onChange={(e) => setNewDate(e.target.value)}
                className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <p className="text-sm font-medium text-slate-700">Available Slots</p>
              {loadingSlots ? (
                <p className="mt-2 text-sm text-slate-500">Loading slots...</p>
              ) : slots.length === 0 ? (
                <p className="mt-2 text-sm text-slate-500">No open slots on this date.</p>
              ) : (
                <div className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-4">
                  {slots.map((slot) => (
                    <button
                      key={slot.start}
                      type="button"
                      onClick={() => setSelectedSlot(slot)}
                      className={`rounded-lg border px-2 py-2 text-xs font-medium ${
                        selectedSlot?.start === slot.start
                          ? 'border-teal-700 bg-teal-700 text-white'
                          : 'border-slate-200 hover:border-teal-400'
                      }`}
                    >
                      {slot.displayTime}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setRescheduleTarget(null)}
                className="rounded-lg border border-slate-200 px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100"
              >
                Close
              </button>
              <button
                type="button"
                disabled={!selectedSlot || rescheduleLoading}
                onClick={handleConfirmReschedule}
                className="rounded-lg bg-teal-700 px-3.5 py-2 text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-60"
              >
                {rescheduleLoading ? 'Saving...' : 'Confirm Reschedule'}
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
