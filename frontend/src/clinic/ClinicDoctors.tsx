import { Plus } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { EmptyState } from '../components/EmptyState';
import { ErrorBanner } from '../components/ErrorBanner';
import { Modal } from '../components/Modal';
import { Pagination } from '../components/Pagination';
import { Button, Field, Input, PageHeader, Sheet, Spinner, Stamp } from '../components/ui';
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
  // Shown inside the form, so a failed save is not hidden behind it.
  const [formError, setFormError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchClinicDoctors(page);
      setItems(res.items);
      setPagination(res.pagination);
    } catch (err) {
      setError(getApiErrorMessage(err, 'We could not load the doctors. Please try again.'));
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
    setFormError(null);
    setModalOpen(true);
  };

  const openEdit = (doc: DoctorRecord) => {
    setEditing(doc);
    setName(doc.name);
    setSpecialty(doc.specialty);
    setFormError(null);
    setModalOpen(true);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFormError(null);
    try {
      if (editing) {
        await updateDoctor(editing._id, { name, specialty });
      } else {
        await createDoctor({ name, specialty, active: true });
      }
      setModalOpen(false);
      await loadData();
    } catch (err) {
      setFormError(getApiErrorMessage(err, 'That did not save. Please try again.'));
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
      setError(getApiErrorMessage(err, `We could not change bookings for ${doc.name}.`));
    }
  };

  const firstLoad = loading && items.length === 0;

  return (
    <div>
      <PageHeader
        eyebrow="Clinic set-up"
        title="Doctors"
        lede="The doctors patients can book with. CareLoop only offers appointments with a doctor whose bookings are open."
        actions={
          <Button variant="primary" icon={<Plus className="h-4 w-4" aria-hidden="true" />} onClick={openCreate}>
            Add doctor
          </Button>
        }
      />

      <div className="space-y-5">
        {error && <ErrorBanner message={error} onRetry={loadData} />}

        {firstLoad ? (
          <Spinner label="Opening the doctors list" />
        ) : items.length === 0 ? (
          !error && (
            <EmptyState
              title="No doctors on the list yet"
              description="Add each doctor who sees patients here. Once a doctor has consulting hours, patients can book with them."
              action={
                <Button variant="primary" onClick={openCreate}>
                  Add the first doctor
                </Button>
              }
            />
          )
        ) : (
          <Sheet flush className={`transition-opacity ${loading ? 'opacity-60' : ''}`}>
            <div className="overflow-x-auto">
              <table className="ledger">
                <thead>
                  <tr>
                    <th>Doctor</th>
                    <th>Specialty</th>
                    <th>Bookings</th>
                    <th aria-label="Actions" />
                  </tr>
                </thead>
                <tbody>
                  {items.map((doc) => (
                    <tr key={doc._id}>
                      <td className={`whitespace-nowrap align-middle font-semibold ${doc.active ? 'text-ink' : 'text-ink-3'}`}>
                        {doc.name}
                      </td>
                      <td className={`whitespace-nowrap align-middle ${doc.active ? 'text-ink-2' : 'text-ink-3'}`}>
                        {doc.specialty}
                      </td>
                      <td className="align-middle">
                        {doc.active ? <Stamp tone="good">Open</Stamp> : <Stamp tone="mute">Closed</Stamp>}
                      </td>
                      <td className="align-middle">
                        <div className="flex justify-end gap-2">
                          <Button small onClick={() => openEdit(doc)}>
                            Edit
                          </Button>
                          <Button
                            small
                            variant="quiet"
                            className="min-w-[8.25rem] justify-start"
                            onClick={() => void toggleActive(doc)}
                          >
                            {doc.active ? 'Close bookings' : 'Reopen bookings'}
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination pagination={pagination} onPageChange={setPage} />
          </Sheet>
        )}
      </div>

      <Modal
        open={modalOpen}
        title={editing ? 'Edit doctor' : 'Add a doctor'}
        onClose={() => setModalOpen(false)}
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          {formError && <ErrorBanner message={formError} />}
          <Field label="Name" hint="As patients know them, for example Dr. Meera Iyer.">
            <Input
              required
              minLength={2}
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
          <Field label="Specialty" hint="For example General medicine, Dermatology, Pediatrics.">
            <Input
              required
              minLength={2}
              value={specialty}
              onChange={(e) => setSpecialty(e.target.value)}
            />
          </Field>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="quiet" onClick={() => setModalOpen(false)} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={saving}>
              {editing ? 'Save changes' : 'Add doctor'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
