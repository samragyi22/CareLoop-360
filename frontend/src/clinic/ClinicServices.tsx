import { Plus } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { EmptyState } from '../components/EmptyState';
import { ErrorBanner } from '../components/ErrorBanner';
import { Modal } from '../components/Modal';
import { Pagination } from '../components/Pagination';
import { StatusPill } from '../components/StatusPill';
import { getApiErrorMessage } from '../services/api';
import { createService, fetchClinicServices, updateService } from '../services/clinic.service';
import type { PaginationMeta, ServiceRecord } from '../services/types';

export function ClinicServices() {
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<ServiceRecord[]>([]);
  const [pagination, setPagination] = useState<PaginationMeta>({
    page: 1,
    limit: 25,
    total: 0,
    totalPages: 1,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ServiceRecord | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [specialty, setSpecialty] = useState('');
  const [durationMinutes, setDurationMinutes] = useState(30);
  const [prep, setPrep] = useState('');
  const [saving, setSaving] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchClinicServices(page);
      setItems(res.items);
      setPagination(res.pagination);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to load services.'));
    } finally {
      setLoading(false);
    }
  }, [page]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const openCreate = () => {
    setEditing(null);
    setName('');
    setDescription('');
    setSpecialty('');
    setDurationMinutes(30);
    setPrep('');
    setModalOpen(true);
  };

  const openEdit = (svc: ServiceRecord) => {
    setEditing(svc);
    setName(svc.name);
    setDescription(svc.description);
    setSpecialty(svc.specialty);
    setDurationMinutes(svc.durationMinutes);
    setPrep(svc.preparationInstructions ?? '');
    setModalOpen(true);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const payload = {
        name,
        description,
        specialty,
        durationMinutes: Number(durationMinutes),
        preparationInstructions: prep,
      };
      if (editing) {
        await updateService(editing._id, payload);
      } else {
        await createService({ ...payload, active: true });
      }
      setModalOpen(false);
      await loadData();
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to save service.'));
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (svc: ServiceRecord) => {
    setError(null);
    try {
      await updateService(svc._id, { active: !svc.active });
      await loadData();
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to update service status.'));
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Services</h1>
          <p className="mt-1 text-sm text-slate-600">
            Configure appointment durations and clinic-approved preparation instructions.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-sky-700 px-4 py-2 text-sm font-medium text-white hover:bg-sky-800"
        >
          <Plus className="h-4 w-4" />
          Add Service
        </button>
      </div>

      {error && <ErrorBanner message={error} onRetry={loadData} />}

      {loading ? (
        <div className="h-48 animate-pulse rounded-xl border border-slate-200 bg-white" />
      ) : items.length === 0 ? (
        <EmptyState
          title="No services configured yet"
          description="Add services with durations so patients can request valid appointment slots."
          action={
            <button
              type="button"
              onClick={openCreate}
              className="rounded-lg bg-sky-700 px-3.5 py-2 text-sm font-medium text-white hover:bg-sky-800"
            >
              Add first service
            </button>
          }
        />
      ) : (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-5 py-3">Service</th>
                  <th className="px-5 py-3">Specialty</th>
                  <th className="px-5 py-3">Duration</th>
                  <th className="px-5 py-3">Status</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((svc) => (
                  <tr key={svc._id}>
                    <td className="px-5 py-3">
                      <p className="font-medium text-slate-900">{svc.name}</p>
                      {svc.description && (
                        <p className="max-w-xs truncate text-xs text-slate-500">
                          {svc.description}
                        </p>
                      )}
                    </td>
                    <td className="px-5 py-3 text-slate-600">{svc.specialty}</td>
                    <td className="px-5 py-3 text-slate-600">{svc.durationMinutes} min</td>
                    <td className="px-5 py-3">
                      <StatusPill
                        label={svc.active ? 'Active' : 'Inactive'}
                        tone={svc.active ? 'ok' : 'neutral'}
                      />
                    </td>
                    <td className="space-x-2 px-5 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => openEdit(svc)}
                        className="rounded-lg border border-slate-200 px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => void toggleActive(svc)}
                        className="rounded-lg border border-slate-200 px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                      >
                        {svc.active ? 'Deactivate' : 'Activate'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination pagination={pagination} onPageChange={setPage} />
        </div>
      )}

      <Modal
        open={modalOpen}
        title={editing ? 'Edit Service' : 'Add Service'}
        onClose={() => setModalOpen(false)}
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="svc-name" className="block text-sm font-medium text-slate-700">
              Service Name
            </label>
            <input
              id="svc-name"
              required
              minLength={2}
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="svc-spec" className="block text-sm font-medium text-slate-700">
                Specialty
              </label>
              <input
                id="svc-spec"
                required
                minLength={2}
                value={specialty}
                onChange={(e) => setSpecialty(e.target.value)}
                className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label htmlFor="svc-dur" className="block text-sm font-medium text-slate-700">
                Duration (minutes)
              </label>
              <input
                id="svc-dur"
                type="number"
                required
                min={5}
                max={480}
                value={durationMinutes}
                onChange={(e) => setDurationMinutes(Number(e.target.value))}
                className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>
          <div>
            <label htmlFor="svc-desc" className="block text-sm font-medium text-slate-700">
              Description
            </label>
            <textarea
              id="svc-desc"
              rows={2}
              maxLength={1000}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label htmlFor="svc-prep" className="block text-sm font-medium text-slate-700">
              Default Preparation Instructions
            </label>
            <textarea
              id="svc-prep"
              rows={3}
              maxLength={2000}
              value={prep}
              onChange={(e) => setPrep(e.target.value)}
              placeholder="e.g., Fast for 8 hours before arrival..."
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
              {saving ? 'Saving...' : editing ? 'Save Changes' : 'Add Service'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
