import { Plus } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { EmptyState } from '../components/EmptyState';
import { ErrorBanner } from '../components/ErrorBanner';
import { Modal } from '../components/Modal';
import { Pagination } from '../components/Pagination';
import { StatusPill } from '../components/StatusPill';
import { getApiErrorMessage } from '../services/api';
import { createDoctor, fetchClinicDoctors, updateDoctor } from '../services/clinic.service';
import type { DoctorRecord, PaginationMeta } from '../services/types';

export function ClinicDoctors() {
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<DoctorRecord[]>([]);
  const [pagination, setPagination] = useState<PaginationMeta>({
    page: 1,
    limit: 25,
    total: 0,
    totalPages: 1,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<DoctorRecord | null>(null);
  const [name, setName] = useState('');
  const [specialty, setSpecialty] = useState('');
  const [saving, setSaving] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchClinicDoctors(page);
      setItems(res.items);
      setPagination(res.pagination);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to load doctors.'));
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
    setSpecialty('');
    setModalOpen(true);
  };

  const openEdit = (doc: DoctorRecord) => {
    setEditing(doc);
    setName(doc.name);
    setSpecialty(doc.specialty);
    setModalOpen(true);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      if (editing) {
        await updateDoctor(editing._id, { name, specialty });
      } else {
        await createDoctor({ name, specialty, active: true });
      }
      setModalOpen(false);
      await loadData();
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to save doctor.'));
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (doc: DoctorRecord) => {
    setError(null);
    try {
      await updateDoctor(doc._id, { active: !doc.active });
      await loadData();
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to update doctor status.'));
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Doctors</h1>
          <p className="mt-1 text-sm text-slate-600">
            Manage doctors and specialties associated with your clinic.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-sky-700 px-4 py-2 text-sm font-medium text-white hover:bg-sky-800"
        >
          <Plus className="h-4 w-4" />
          Add Doctor
        </button>
      </div>

      {error && <ErrorBanner message={error} onRetry={loadData} />}

      {loading ? (
        <div className="h-48 animate-pulse rounded-xl border border-slate-200 bg-white" />
      ) : items.length === 0 ? (
        <EmptyState
          title="No doctors added yet"
          description="Add your clinic’s doctors so availability schedules and appointment requests can be assigned."
          action={
            <button
              type="button"
              onClick={openCreate}
              className="rounded-lg bg-sky-700 px-3.5 py-2 text-sm font-medium text-white hover:bg-sky-800"
            >
              Add first doctor
            </button>
          }
        />
      ) : (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-5 py-3">Name</th>
                  <th className="px-5 py-3">Specialty</th>
                  <th className="px-5 py-3">Status</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((doc) => (
                  <tr key={doc._id}>
                    <td className="px-5 py-3 font-medium text-slate-900">{doc.name}</td>
                    <td className="px-5 py-3 text-slate-600">{doc.specialty}</td>
                    <td className="px-5 py-3">
                      <StatusPill
                        label={doc.active ? 'Active' : 'Inactive'}
                        tone={doc.active ? 'ok' : 'neutral'}
                      />
                    </td>
                    <td className="space-x-2 px-5 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => openEdit(doc)}
                        className="rounded-lg border border-slate-200 px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => void toggleActive(doc)}
                        className="rounded-lg border border-slate-200 px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                      >
                        {doc.active ? 'Deactivate' : 'Activate'}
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
        title={editing ? 'Edit Doctor' : 'Add Doctor'}
        onClose={() => setModalOpen(false)}
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="doc-name" className="block text-sm font-medium text-slate-700">
              Doctor Name
            </label>
            <input
              id="doc-name"
              required
              minLength={2}
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label htmlFor="doc-spec" className="block text-sm font-medium text-slate-700">
              Specialty
            </label>
            <input
              id="doc-spec"
              required
              minLength={2}
              value={specialty}
              onChange={(e) => setSpecialty(e.target.value)}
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
              {saving ? 'Saving...' : editing ? 'Save Changes' : 'Add Doctor'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
