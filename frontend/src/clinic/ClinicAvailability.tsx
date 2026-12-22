import { Plus, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ConfirmModal } from '../components/ConfirmModal';
import { EmptyState } from '../components/EmptyState';
import { ErrorBanner } from '../components/ErrorBanner';
import { Modal } from '../components/Modal';
import { StatusPill } from '../components/StatusPill';
import { getApiErrorMessage } from '../services/api';
import {
  createAvailability,
  deleteAvailability,
  fetchClinicAvailability,
  fetchClinicDoctors,
  updateAvailability,
} from '../services/clinic.service';
import { DAY_LABELS, type AvailabilityRecord, type DoctorRecord } from '../services/types';

export function ClinicAvailability() {
  const [doctors, setDoctors] = useState<DoctorRecord[]>([]);
  const [doctorFilter, setDoctorFilter] = useState('');
  const [items, setItems] = useState<AvailabilityRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [doctorId, setDoctorId] = useState('');
  const [dayOfWeek, setDayOfWeek] = useState(1);
  const [startTime, setStartTime] = useState('09:00');
  const [endTime, setEndTime] = useState('17:00');
  const [slotDurationMinutes, setSlotDurationMinutes] = useState(30);
  const [timezone, setTimezone] = useState('UTC');
  const [saving, setSaving] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<AvailabilityRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [docRes, availList] = await Promise.all([
        fetchClinicDoctors(1),
        fetchClinicAvailability(doctorFilter || undefined),
      ]);
      setDoctors(docRes.items);
      setItems(availList);
      if (!doctorId && docRes.items[0]) setDoctorId(docRes.items[0]._id);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to load availability schedules.'));
    } finally {
      setLoading(false);
    }
  }, [doctorFilter, doctorId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await createAvailability({
        doctorId,
        dayOfWeek: Number(dayOfWeek),
        startTime,
        endTime,
        slotDurationMinutes: Number(slotDurationMinutes),
        timezone: timezone.trim(),
        active: true,
      });
      setModalOpen(false);
      await loadData();
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to add availability window.'));
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (rec: AvailabilityRecord) => {
    setError(null);
    try {
      await updateAvailability(rec._id, { active: !rec.active });
      await loadData();
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to update schedule status.'));
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setError(null);
    try {
      await deleteAvailability(deleteTarget._id);
      setDeleteTarget(null);
      await loadData();
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to delete availability window.'));
    } finally {
      setDeleting(false);
    }
  };

  const getDoctorLabel = (ref: DoctorRecord | string) =>
    typeof ref === 'object' ? `${ref.name} (${ref.specialty})` : 'Doctor';

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Availability</h1>
          <p className="mt-1 text-sm text-slate-600">
            Configure working days, hours, and slot intervals. Overlapping active schedules for the
            same doctor are blocked automatically.
          </p>
        </div>
        <button
          type="button"
          disabled={doctors.length === 0}
          onClick={() => setModalOpen(true)}
          className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-sky-700 px-4 py-2 text-sm font-medium text-white hover:bg-sky-800 disabled:opacity-50"
        >
          <Plus className="h-4 w-4" />
          Add Schedule
        </button>
      </div>

      <select
        aria-label="Filter by doctor"
        value={doctorFilter}
        onChange={(e) => setDoctorFilter(e.target.value)}
        className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
      >
        <option value="">All doctors</option>
        {doctors.map((d) => (
          <option key={d._id} value={d._id}>
            {d.name}
          </option>
        ))}
      </select>

      {error && <ErrorBanner message={error} onRetry={loadData} />}

      {loading ? (
        <div className="h-48 animate-pulse rounded-xl border border-slate-200 bg-white" />
      ) : items.length === 0 ? (
        <EmptyState
          title="No availability configured"
          description={
            doctors.length === 0
              ? 'Add a doctor first before configuring working hours.'
              : 'Add working days and hours so patients can see open appointment slots.'
          }
        />
      ) : (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-5 py-3">Doctor</th>
                  <th className="px-5 py-3">Day</th>
                  <th className="px-5 py-3">Hours</th>
                  <th className="px-5 py-3">Slot</th>
                  <th className="px-5 py-3">Timezone</th>
                  <th className="px-5 py-3">Status</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((rec) => (
                  <tr key={rec._id}>
                    <td className="px-5 py-3 font-medium text-slate-900">
                      {getDoctorLabel(rec.doctorId)}
                    </td>
                    <td className="px-5 py-3 text-slate-700">{DAY_LABELS[rec.dayOfWeek]}</td>
                    <td className="px-5 py-3 text-slate-700">
                      {rec.startTime} – {rec.endTime}
                    </td>
                    <td className="px-5 py-3 text-slate-600">{rec.slotDurationMinutes} min</td>
                    <td className="px-5 py-3 text-slate-600">{rec.timezone}</td>
                    <td className="px-5 py-3">
                      <StatusPill
                        label={rec.active ? 'Active' : 'Paused'}
                        tone={rec.active ? 'ok' : 'neutral'}
                      />
                    </td>
                    <td className="flex items-center justify-end gap-2 px-5 py-3">
                      <button
                        type="button"
                        onClick={() => void toggleActive(rec)}
                        className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                      >
                        {rec.active ? 'Pause' : 'Activate'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(rec)}
                        aria-label="Delete schedule"
                        className="rounded-lg border border-red-200 p-1.5 text-red-700 hover:bg-red-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <Modal open={modalOpen} title="Add Availability Window" onClose={() => setModalOpen(false)}>
        <form onSubmit={handleCreate} className="space-y-4">
          <div>
            <label htmlFor="av-doc" className="block text-sm font-medium text-slate-700">
              Doctor
            </label>
            <select
              id="av-doc"
              required
              value={doctorId}
              onChange={(e) => setDoctorId(e.target.value)}
              className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              {doctors.map((d) => (
                <option key={d._id} value={d._id}>
                  {d.name} ({d.specialty})
                </option>
              ))}
            </select>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="av-day" className="block text-sm font-medium text-slate-700">
                Day of Week
              </label>
              <select
                id="av-day"
                value={dayOfWeek}
                onChange={(e) => setDayOfWeek(Number(e.target.value))}
                className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                {DAY_LABELS.map((label, idx) => (
                  <option key={label} value={idx}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="av-slot" className="block text-sm font-medium text-slate-700">
                Slot Interval (min)
              </label>
              <input
                id="av-slot"
                type="number"
                required
                min={5}
                max={240}
                value={slotDurationMinutes}
                onChange={(e) => setSlotDurationMinutes(Number(e.target.value))}
                className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label htmlFor="av-start" className="block text-sm font-medium text-slate-700">
                Start Time
              </label>
              <input
                id="av-start"
                type="time"
                required
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
                className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label htmlFor="av-end" className="block text-sm font-medium text-slate-700">
                End Time
              </label>
              <input
                id="av-end"
                type="time"
                required
                value={endTime}
                onChange={(e) => setEndTime(e.target.value)}
                className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>
          <div>
            <label htmlFor="av-tz" className="block text-sm font-medium text-slate-700">
              Timezone (IANA)
            </label>
            <input
              id="av-tz"
              required
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
              placeholder="e.g., UTC or America/New_York"
              className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="rounded-lg border border-slate-200 px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-sky-700 px-4 py-2 text-sm font-medium text-white hover:bg-sky-800 disabled:opacity-60"
            >
              {saving ? 'Saving...' : 'Add Window'}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title="Delete availability schedule"
        message={
          deleteTarget
            ? `Remove ${DAY_LABELS[deleteTarget.dayOfWeek]} ${deleteTarget.startTime}–${deleteTarget.endTime} schedule?`
            : ''
        }
        confirmLabel="Delete"
        loading={deleting}
        onConfirm={() => void handleDelete()}
        onClose={() => setDeleteTarget(null)}
      />
    </div>
  );
}
