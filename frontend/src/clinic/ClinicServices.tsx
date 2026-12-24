import { Plus } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { EmptyState } from '../components/EmptyState';
import { ErrorBanner } from '../components/ErrorBanner';
import { Modal } from '../components/Modal';
import { Pagination } from '../components/Pagination';
import { Button, Field, Input, PageHeader, Sheet, Spinner, Stamp, Textarea } from '../components/ui';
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
  // Shown inside the form, so a failed save is not hidden behind it.
  const [formError, setFormError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchClinicServices(page);
      setItems(res.items);
      setPagination(res.pagination);
    } catch (err) {
      setError(getApiErrorMessage(err, 'We could not load the services. Please try again.'));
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
    setFormError(null);
    setModalOpen(true);
  };

  const openEdit = (svc: ServiceRecord) => {
    setEditing(svc);
    setName(svc.name);
    setDescription(svc.description);
    setSpecialty(svc.specialty);
    setDurationMinutes(svc.durationMinutes);
    setPrep(svc.preparationInstructions ?? '');
    setFormError(null);
    setModalOpen(true);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFormError(null);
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
      setFormError(getApiErrorMessage(err, 'That did not save. Please try again.'));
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
      setError(getApiErrorMessage(err, `We could not change “${svc.name}”.`));
    }
  };

  const firstLoad = loading && items.length === 0;

  return (
    <div>
      <PageHeader
        eyebrow="Clinic set-up"
        title="Services"
        lede="What patients can book, how long each visit takes, and what they should do beforehand. CareLoop reads the preparation out to the patient."
        actions={
          <Button variant="primary" icon={<Plus className="h-4 w-4" aria-hidden="true" />} onClick={openCreate}>
            Add service
          </Button>
        }
      />

      <div className="space-y-5">
        {error && <ErrorBanner message={error} onRetry={loadData} />}

        {firstLoad ? (
          <Spinner label="Opening the services list" />
        ) : items.length === 0 ? (
          !error && (
            <EmptyState
              title="No services yet"
              description="Add the visits and tests your clinic offers, with how long each one takes, so patients can book the right time."
              action={
                <Button variant="primary" onClick={openCreate}>
                  Add the first service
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
                    <th>Service</th>
                    <th>Specialty</th>
                    <th>Visit length</th>
                    <th>Status</th>
                    <th aria-label="Actions" />
                  </tr>
                </thead>
                <tbody>
                  {items.map((svc) => {
                    const preparation = (svc.preparationInstructions ?? '').trim();
                    return (
                      <tr key={svc._id}>
                        <td className="min-w-[17rem]">
                          <p className={`font-semibold ${svc.active ? 'text-ink' : 'text-ink-3'}`}>{svc.name}</p>
                          {svc.description && <p className="max-w-xl text-sm text-ink-3">{svc.description}</p>}
                          {preparation ? (
                            <p className="mt-2 max-w-xl text-ink-2">
                              <span className="label mr-2">Before the visit</span>
                              {preparation}
                            </p>
                          ) : (
                            <p className="mt-2 text-sm text-ink-3">
                              No preparation needed, so CareLoop has nothing to read out.
                            </p>
                          )}
                        </td>
                        <td className={`whitespace-nowrap ${svc.active ? 'text-ink-2' : 'text-ink-3'}`}>
                          {svc.specialty}
                        </td>
                        <td className="num whitespace-nowrap">{svc.durationMinutes} min</td>
                        <td>
                          {svc.active ? <Stamp tone="good">Offered</Stamp> : <Stamp tone="mute">Not offered</Stamp>}
                        </td>
                        <td>
                          <div className="-my-1 flex justify-end gap-2">
                            <Button small onClick={() => openEdit(svc)}>
                              Edit
                            </Button>
                            <Button
                              small
                              variant="quiet"
                              className="min-w-[6.75rem] justify-start"
                              onClick={() => void toggleActive(svc)}
                            >
                              {svc.active ? 'Stop offering' : 'Offer again'}
                            </Button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <Pagination pagination={pagination} onPageChange={setPage} />
          </Sheet>
        )}
      </div>

      <Modal
        open={modalOpen}
        title={editing ? 'Edit service' : 'Add a service'}
        onClose={() => setModalOpen(false)}
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          {formError && <ErrorBanner message={formError} />}
          <Field label="Name" hint="What patients ask for, for example General consultation.">
            <Input
              required
              minLength={2}
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Specialty">
              <Input
                required
                minLength={2}
                value={specialty}
                onChange={(e) => setSpecialty(e.target.value)}
              />
            </Field>
            <Field label="Visit length" hint="In minutes.">
              <Input
                type="number"
                inputMode="numeric"
                required
                min={5}
                max={480}
                value={durationMinutes}
                onChange={(e) => setDurationMinutes(Number(e.target.value))}
              />
            </Field>
          </div>
          <Field label="What it is" hint="One line a patient would understand.">
            <Textarea
              rows={2}
              maxLength={1000}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </Field>
          <Field
            label="Before the visit"
            hint="CareLoop reads this to every patient who books this service. Leave it empty if there is nothing to prepare."
          >
            <Textarea
              rows={3}
              maxLength={2000}
              value={prep}
              onChange={(e) => setPrep(e.target.value)}
              placeholder="Do not eat or drink anything except water for 8 hours before you come."
            />
          </Field>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="quiet" onClick={() => setModalOpen(false)} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={saving}>
              {editing ? 'Save changes' : 'Add service'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
