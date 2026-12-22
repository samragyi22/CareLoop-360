import { useCallback, useEffect, useState } from 'react';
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
  fetchClinicAppointmentDetail,
  fetchClinicAppointments,
  fetchClinicDoctors,
  rescheduleClinicAppointment,
  updateClinicAppointmentStatus,
} from '../services/clinic.service';
import type {
  AppointmentRecord,
  ConsentRecord,
  DoctorRecord,
  PaginationMeta,
  PatientProfileRecord,
} from '../services/types';

const STATUS_OPTIONS = [
  '',
  'REQUESTED',
  'PENDING',
  'CONFIRMED',
  'RESCHEDULED',
  'COMPLETED',
  'CANCELLED',
  'REJECTED',
  'NO_SHOW',
];

function getPatientInfo(patient: PatientProfileRecord | string) {
  if (typeof patient === 'string') return { name: 'Patient', email: '', phone: '' };
  return {
    name: patient.userId?.name ?? 'Patient',
    email: patient.userId?.email ?? '',
    phone: patient.userId?.phone ?? '',
  };
}

export function ClinicAppointments() {
  const [statusFilter, setStatusFilter] = useState('');
  const [doctorFilter, setDoctorFilter] = useState('');
  const [page, setPage] = useState(1);
  const [doctors, setDoctors] = useState<DoctorRecord[]>([]);
  const [items, setItems] = useState<AppointmentRecord[]>([]);
  const [pagination, setPagination] = useState<PaginationMeta>({
    page: 1,
    limit: 15,
    total: 0,
    totalPages: 1,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [detailTarget, setDetailTarget] = useState<AppointmentRecord | null>(null);
  const [detailConsents, setDetailConsents] = useState<ConsentRecord[]>([]);
  const [prepDraft, setPrepDraft] = useState('');
  const [reasonDraft, setReasonDraft] = useState('');
  const [actionLoading, setActionLoading] = useState(false);

  const [rescheduleDate, setRescheduleDate] = useState('');
  const [rescheduleTz, setRescheduleTz] = useState('UTC');

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [apptRes, docRes] = await Promise.all([
        fetchClinicAppointments({
          status: statusFilter || undefined,
          doctorId: doctorFilter || undefined,
          page,
          limit: 15,
        }),
        fetchClinicDoctors(1),
      ]);
      setItems(apptRes.items);
      setPagination(apptRes.pagination);
      setDoctors(docRes.items);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to load clinic appointments.'));
    } finally {
      setLoading(false);
    }
  }, [statusFilter, doctorFilter, page]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const openDetail = async (appt: AppointmentRecord) => {
    setError(null);
    try {
      const detail = await fetchClinicAppointmentDetail(appt._id);
      setDetailTarget(detail.appointment);
      setDetailConsents(detail.consents);
      setPrepDraft(detail.appointment.preparationInstructions ?? '');
      setReasonDraft(detail.appointment.statusReason ?? '');
      setRescheduleTz(detail.appointment.timezone || 'UTC');
      setRescheduleDate('');
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to load appointment details.'));
    }
  };

  const applyStatus = async (
    nextStatus: 'PENDING' | 'CONFIRMED' | 'REJECTED' | 'CANCELLED' | 'COMPLETED' | 'NO_SHOW'
  ) => {
    if (!detailTarget) return;
    setActionLoading(true);
    setError(null);
    try {
      const updated = await updateClinicAppointmentStatus(detailTarget._id, {
        status: nextStatus,
        statusReason: reasonDraft.trim() || undefined,
        preparationInstructions: prepDraft.trim(),
      });
      setDetailTarget(updated.appointment);
      setDetailConsents(updated.consents);
      await loadData();
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to update appointment status.'));
    } finally {
      setActionLoading(false);
    }
  };

  const handleReschedule = async () => {
    if (!detailTarget || !rescheduleDate) return;
    setActionLoading(true);
    setError(null);
    try {
      const iso = new Date(rescheduleDate).toISOString();
      const updated = await rescheduleClinicAppointment(detailTarget._id, {
        appointmentDate: iso,
        timezone: rescheduleTz,
        reason: reasonDraft.trim() || 'Rescheduled by clinic',
      });
      setDetailTarget(updated.appointment);
      setRescheduleDate('');
      await loadData();
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to reschedule appointment.'));
    } finally {
      setActionLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Appointments</h1>
        <p className="mt-1 text-sm text-slate-600">
          Review patient requests, update statuses, provide preparation instructions, and reschedule
          within doctor availability. Clinic approval sets <strong>Clinic confirmed</strong> (not
          external provider confirmed).
        </p>
      </div>

      <div className="flex flex-wrap gap-3">
        <select
          aria-label="Filter by status"
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value);
            setPage(1);
          }}
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
        >
          {STATUS_OPTIONS.map((s) => (
            <option key={s || 'all'} value={s}>
              {s || 'All statuses'}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter by doctor"
          value={doctorFilter}
          onChange={(e) => {
            setDoctorFilter(e.target.value);
            setPage(1);
          }}
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
        >
          <option value="">All doctors</option>
          {doctors.map((d) => (
            <option key={d._id} value={d._id}>
              {d.name}
            </option>
          ))}
        </select>
      </div>

      {error && <ErrorBanner message={error} onRetry={loadData} />}

      {loading ? (
        <div className="h-56 animate-pulse rounded-xl border border-slate-200 bg-white" />
      ) : items.length === 0 ? (
        <EmptyState
          title="No appointments found"
          description="Try clearing filters or wait for patients to request appointments."
        />
      ) : (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-4 py-3">Patient</th>
                  <th className="px-4 py-3">Doctor / Service</th>
                  <th className="px-4 py-3">Date & Time</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((appt) => {
                  const patient = getPatientInfo(appt.patientId);
                  return (
                    <tr key={appt._id}>
                      <td className="px-4 py-3">
                        <p className="font-medium text-slate-900">{patient.name}</p>
                        <p className="text-xs text-slate-500">{patient.phone || patient.email}</p>
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-medium text-slate-900">{appt.doctorId?.name}</p>
                        <p className="text-xs text-slate-500">
                          {appt.serviceId?.name} ({appt.durationMinutes} min)
                        </p>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-xs text-slate-600">
                        <div>{new Date(appt.appointmentDate).toLocaleString()}</div>
                        <div className="text-slate-400">{appt.timezone}</div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-col items-start gap-1">
                          <StatusPill
                            label={appt.status}
                            tone={getAppointmentStatusTone(appt.status)}
                          />
                          <span className="text-[11px] text-slate-500">
                            {getConfirmationLabel(appt.confirmationStatus)}
                          </span>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => void openDetail(appt)}
                          className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                        >
                          Manage
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <Pagination pagination={pagination} onPageChange={setPage} />
        </div>
      )}

      <Modal
        open={Boolean(detailTarget)}
        title="Manage Appointment"
        onClose={() => setDetailTarget(null)}
        maxWidthClass="max-w-2xl"
      >
        {detailTarget && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center gap-2">
              <StatusPill
                label={detailTarget.status}
                tone={getAppointmentStatusTone(detailTarget.status)}
              />
              <StatusPill
                label={getConfirmationLabel(detailTarget.confirmationStatus)}
                tone={detailTarget.confirmationStatus === 'CLINIC_CONFIRMED' ? 'info' : 'neutral'}
              />
            </div>

            <div className="grid gap-3 rounded-lg bg-slate-50 p-4 text-sm sm:grid-cols-2">
              <div>
                <p className="text-xs text-slate-500">Patient</p>
                <p className="font-medium text-slate-900">
                  {getPatientInfo(detailTarget.patientId).name}
                </p>
                <p className="text-xs text-slate-500">
                  {getPatientInfo(detailTarget.patientId).email}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Doctor / Service</p>
                <p className="font-medium text-slate-900">{detailTarget.doctorId?.name}</p>
                <p className="text-xs text-slate-500">
                  {detailTarget.serviceId?.name} ({detailTarget.durationMinutes} min)
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Scheduled Time</p>
                <p className="font-medium text-slate-900">
                  {new Date(detailTarget.appointmentDate).toLocaleString()} ({detailTarget.timezone})
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Patient Reason</p>
                <p className="text-slate-700">{detailTarget.reason || '—'}</p>
              </div>
            </div>

            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Patient Communication Consents
              </p>
              {detailConsents.length === 0 ? (
                <p className="mt-1 text-xs text-slate-500">No consent records set yet.</p>
              ) : (
                <div className="mt-2 flex flex-wrap gap-2">
                  {detailConsents.map((c) => (
                    <StatusPill
                      key={c._id}
                      label={`${c.consentPurpose.replace(/_/g, ' ')} (${c.communicationChannel}): ${c.status}`}
                      tone={c.status === 'GRANTED' ? 'ok' : c.status === 'REVOKED' ? 'error' : 'neutral'}
                    />
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-3">
              <div>
                <label htmlFor="prep" className="block text-sm font-medium text-slate-700">
                  Preparation Instructions (visible to patient)
                </label>
                <textarea
                  id="prep"
                  rows={3}
                  maxLength={2000}
                  value={prepDraft}
                  onChange={(e) => setPrepDraft(e.target.value)}
                  className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label htmlFor="status-note" className="block text-sm font-medium text-slate-700">
                  Status / Action Note
                </label>
                <input
                  id="status-note"
                  maxLength={500}
                  value={reasonDraft}
                  onChange={(e) => setReasonDraft(e.target.value)}
                  className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-2 border-t border-slate-200 pt-4">
              {['REQUESTED', 'RESCHEDULED'].includes(detailTarget.status) && (
                <button
                  type="button"
                  disabled={actionLoading}
                  onClick={() => void applyStatus('PENDING')}
                  className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-800 hover:bg-amber-100 disabled:opacity-60"
                >
                  Mark Pending
                </button>
              )}
              {['REQUESTED', 'PENDING', 'RESCHEDULED'].includes(detailTarget.status) && (
                <button
                  type="button"
                  disabled={actionLoading}
                  onClick={() => void applyStatus('CONFIRMED')}
                  className="rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800 disabled:opacity-60"
                >
                  Approve (Clinic Confirmed)
                </button>
              )}
              {['REQUESTED', 'PENDING'].includes(detailTarget.status) && (
                <button
                  type="button"
                  disabled={actionLoading}
                  onClick={() => void applyStatus('REJECTED')}
                  className="rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-100 disabled:opacity-60"
                >
                  Reject
                </button>
              )}
              {['CONFIRMED', 'RESCHEDULED'].includes(detailTarget.status) && (
                <>
                  <button
                    type="button"
                    disabled={actionLoading}
                    onClick={() => void applyStatus('COMPLETED')}
                    className="rounded-lg bg-sky-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-800 disabled:opacity-60"
                  >
                    Complete
                  </button>
                  <button
                    type="button"
                    disabled={actionLoading}
                    onClick={() => void applyStatus('NO_SHOW')}
                    className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-60"
                  >
                    No-Show
                  </button>
                </>
              )}
              {['REQUESTED', 'PENDING', 'CONFIRMED', 'RESCHEDULED'].includes(detailTarget.status) && (
                <button
                  type="button"
                  disabled={actionLoading}
                  onClick={() => void applyStatus('CANCELLED')}
                  className="rounded-lg border border-red-200 px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-60"
                >
                  Cancel
                </button>
              )}
            </div>

            {['REQUESTED', 'PENDING', 'CONFIRMED', 'RESCHEDULED'].includes(detailTarget.status) && (
              <div className="space-y-2 border-t border-slate-200 pt-4">
                <p className="text-sm font-medium text-slate-800">Reschedule Appointment</p>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    type="datetime-local"
                    value={rescheduleDate}
                    onChange={(e) => setRescheduleDate(e.target.value)}
                    className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                  <input
                    value={rescheduleTz}
                    onChange={(e) => setRescheduleTz(e.target.value)}
                    placeholder="Timezone (e.g. UTC)"
                    className="rounded-lg border border-slate-300 px-3 py-2 text-sm sm:w-44"
                  />
                  <button
                    type="button"
                    disabled={!rescheduleDate || actionLoading}
                    onClick={() => void handleReschedule()}
                    className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-60"
                  >
                    Reschedule
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
