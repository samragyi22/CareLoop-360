import { Plus } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { EmptyState } from '../components/EmptyState';
import { ErrorBanner } from '../components/ErrorBanner';
import { Modal } from '../components/Modal';
import { Pagination } from '../components/Pagination';
import { getVerificationTone, StatusPill } from '../components/StatusPill';
import { Button, Field, Input, PageHeader, Select, Sheet, Spinner } from '../components/ui';
import {
  createAdminClinic,
  fetchAdminClinics,
  updateAdminClinic,
} from '../services/admin.service';
import { getApiErrorMessage } from '../services/api';
import type { ClinicRecord, ClinicVerificationStatus, PaginationMeta } from '../services/types';
import { formatDay } from '../utils/format';

const STATUSES: ClinicVerificationStatus[] = ['PENDING', 'VERIFIED', 'REJECTED', 'SUSPENDED'];

const STATUS_LABEL: Record<ClinicVerificationStatus, string> = {
  PENDING: 'Pending',
  VERIFIED: 'Verified',
  REJECTED: 'Rejected',
  SUSPENDED: 'Suspended',
};

// The usual next step for a clinic in each state. Any other change is made from the edit form.
// The step a clinic is waiting on is outlined; the ones that take something away stay quiet.
const NEXT_STEPS: Record<
  ClinicVerificationStatus,
  Array<{ to: ClinicVerificationStatus; label: string; quiet?: boolean }>
> = {
  PENDING: [
    { to: 'VERIFIED', label: 'Verify' },
    { to: 'REJECTED', label: 'Reject', quiet: true },
  ],
  VERIFIED: [{ to: 'SUSPENDED', label: 'Suspend', quiet: true }],
  REJECTED: [{ to: 'PENDING', label: 'Review again' }],
  SUSPENDED: [{ to: 'VERIFIED', label: 'Reinstate' }],
};

export function AdminClinics() {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<ClinicRecord[]>([]);
  const [pagination, setPagination] = useState<PaginationMeta>({
    page: 1,
    limit: 20,
    total: 0,
    totalPages: 1,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ClinicRecord | null>(null);
  const [name, setName] = useState('');
  const [street, setStreet] = useState('');
  const [city, setCity] = useState('');
  const [state, setState] = useState('');
  const [postalCode, setPostalCode] = useState('');
  const [country, setCountry] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [website, setWebsite] = useState('');
  const [verificationStatus, setVerificationStatus] =
    useState<ClinicVerificationStatus>('PENDING');
  const [saving, setSaving] = useState(false);
  // A failed save is reported inside the form, where the person is looking.
  const [formError, setFormError] = useState<string | null>(null);
  // The row whose status is being changed, so its buttons can show they are busy.
  const [changingId, setChangingId] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchAdminClinics({
        page,
        limit: 20,
        search: search.trim() || undefined,
        verificationStatus: statusFilter || undefined,
      });
      setItems(res.items);
      setPagination(res.pagination);
    } catch (err) {
      setError(getApiErrorMessage(err, 'We could not open the list of clinics.'));
    } finally {
      setLoading(false);
    }
  }, [page, search, statusFilter]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const openCreate = () => {
    setEditing(null);
    setName('');
    setStreet('');
    setCity('');
    setState('');
    setPostalCode('');
    setCountry('');
    setPhone('');
    setEmail('');
    setWebsite('');
    setVerificationStatus('PENDING');
    setFormError(null);
    setModalOpen(true);
  };

  const openEdit = (clinic: ClinicRecord) => {
    setEditing(clinic);
    setName(clinic.name);
    setStreet(clinic.address.street);
    setCity(clinic.address.city);
    setState(clinic.address.state);
    setPostalCode(clinic.address.postalCode);
    setCountry(clinic.address.country);
    setPhone(clinic.contactDetails.phone);
    setEmail(clinic.contactDetails.email);
    setWebsite(clinic.contactDetails.website ?? '');
    setVerificationStatus(clinic.verificationStatus);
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
        address: { street, city, state, postalCode, country },
        contactDetails: { phone, email, website: website.trim() || undefined },
        verificationStatus,
      };
      if (editing) {
        await updateAdminClinic(editing._id, payload);
      } else {
        await createAdminClinic(payload);
      }
      setModalOpen(false);
      await loadData();
    } catch (err) {
      setFormError(getApiErrorMessage(err, 'We could not save this clinic.'));
    } finally {
      setSaving(false);
    }
  };

  const quickUpdateStatus = async (clinic: ClinicRecord, nextStatus: ClinicVerificationStatus) => {
    setError(null);
    setChangingId(clinic._id);
    try {
      await updateAdminClinic(clinic._id, { verificationStatus: nextStatus });
      await loadData();
    } catch (err) {
      setError(getApiErrorMessage(err, 'We could not change the verification of this clinic.'));
    } finally {
      setChangingId(null);
    }
  };

  const filtering = Boolean(search.trim() || statusFilter);
  const clearFilters = () => {
    setSearch('');
    setStatusFilter('');
    setPage(1);
  };

  return (
    <div>
      <PageHeader
        eyebrow="On the register"
        title="Clinics"
        lede="Every clinic on CareLoop. Patients can book with a clinic only once it has been verified."
        actions={
          <Button variant="primary" icon={<Plus className="h-4 w-4" aria-hidden="true" />} onClick={openCreate}>
            Add a clinic
          </Button>
        }
      />

      <div className="mb-4 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="grid w-full grid-cols-1 gap-3 sm:flex sm:w-auto sm:items-end">
          <Field label="Find a clinic" className="sm:w-64">
            <Input
              type="search"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Clinic name"
              className="[&::-webkit-search-cancel-button]:cursor-pointer [&::-webkit-search-cancel-button]:grayscale"
            />
          </Field>
          <Field label="Verification" className="sm:w-48">
            <Select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
            >
              <option value="">Any status</option>
              {STATUSES.map((s) => (
                <option key={s} value={s}>
                  {STATUS_LABEL[s]}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        {!loading && items.length > 0 && (
          <p className="pb-1 text-sm text-ink-3">
            <span className="num text-ink">{pagination.total}</span>{' '}
            {pagination.total === 1 ? 'clinic' : 'clinics'}
            {filtering ? ' found' : ''}
          </p>
        )}
      </div>

      {error && (
        <div className="mb-4">
          <ErrorBanner message={error} onRetry={loadData} />
        </div>
      )}

      {loading && items.length === 0 ? (
        <Spinner label="Opening the clinic register" />
      ) : items.length === 0 ? (
        filtering ? (
          <EmptyState
            title="No clinic matches that"
            description="Check the spelling of the name, or look across every verification status."
            action={<Button onClick={clearFilters}>Show all clinics</Button>}
          />
        ) : (
          <EmptyState
            title="No clinics yet"
            description="Add the first clinic here. Its doctors, services and front-desk staff can be set up once it is on the register."
            action={<Button onClick={openCreate}>Add a clinic</Button>}
          />
        )
      ) : (
        <Sheet flush className={`transition-opacity ${loading ? 'opacity-60' : ''}`}>
          <div className="overflow-x-auto" aria-busy={loading}>
            <table className="ledger">
              <thead>
                <tr>
                  <th>Clinic</th>
                  <th>Address</th>
                  <th>Front desk</th>
                  <th>Added</th>
                  <th>Verification</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {items.map((clinic) => (
                  <tr key={clinic._id}>
                    <td className="min-w-[13rem] font-semibold text-ink">{clinic.name}</td>
                    <td className="min-w-[14rem] text-ink-2">
                      <p>{clinic.address.street}</p>
                      <p className="mt-0.5 text-sm text-ink-3">
                        {clinic.address.city}, {clinic.address.state}{' '}
                        <span className="num">{clinic.address.postalCode}</span>, {clinic.address.country}
                      </p>
                    </td>
                    <td>
                      <p className="num whitespace-nowrap text-sm text-ink-2">
                        {clinic.contactDetails.phone}
                      </p>
                      <p className="mt-0.5 text-sm text-ink-3">{clinic.contactDetails.email}</p>
                    </td>
                    <td className="num whitespace-nowrap text-sm text-ink-2">
                      {clinic.createdAt ? formatDay(clinic.createdAt) : <span className="text-ink-3">—</span>}
                    </td>
                    <td>
                      <StatusPill
                        label={STATUS_LABEL[clinic.verificationStatus] ?? clinic.verificationStatus}
                        tone={getVerificationTone(clinic.verificationStatus)}
                      />
                    </td>
                    <td>
                      <div className="flex justify-end gap-1.5">
                        {(NEXT_STEPS[clinic.verificationStatus] ?? []).map((step) => (
                          <Button
                            key={step.to}
                            small
                            variant={step.quiet ? 'quiet' : 'line'}
                            disabled={changingId === clinic._id}
                            aria-label={`${step.label}: ${clinic.name}`}
                            onClick={() => void quickUpdateStatus(clinic, step.to)}
                          >
                            {step.label}
                          </Button>
                        ))}
                        <Button
                          small
                          variant="quiet"
                          aria-label={`Edit ${clinic.name}`}
                          onClick={() => openEdit(clinic)}
                        >
                          Edit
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

      <Modal
        open={modalOpen}
        title={editing ? 'Edit clinic details' : 'Add a clinic'}
        onClose={() => setModalOpen(false)}
        maxWidthClass="max-w-xl"
      >
        <form onSubmit={handleSubmit} className="space-y-5">
          {formError && <ErrorBanner message={formError} />}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Clinic name" className="sm:col-span-2">
              <Input required minLength={2} value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
            <Field label="Front desk phone">
              <Input type="tel" required value={phone} onChange={(e) => setPhone(e.target.value)} />
            </Field>
            <Field label="Email">
              <Input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
            </Field>
            <Field label="Street address" className="sm:col-span-2">
              <Input required value={street} onChange={(e) => setStreet(e.target.value)} />
            </Field>
            <Field label="City">
              <Input required value={city} onChange={(e) => setCity(e.target.value)} />
            </Field>
            <Field label="State">
              <Input required value={state} onChange={(e) => setState(e.target.value)} />
            </Field>
            <Field label="PIN code">
              <Input required value={postalCode} onChange={(e) => setPostalCode(e.target.value)} />
            </Field>
            <Field label="Country">
              <Input required value={country} onChange={(e) => setCountry(e.target.value)} />
            </Field>
            <Field label="Website" hint="Leave blank if the clinic has none.">
              <Input value={website} onChange={(e) => setWebsite(e.target.value)} />
            </Field>
            <Field label="Verification" hint="Only verified clinics can take bookings.">
              <Select
                value={verificationStatus}
                onChange={(e) => setVerificationStatus(e.target.value as ClinicVerificationStatus)}
              >
                {STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {STATUS_LABEL[s]}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <div className="flex justify-end gap-2 border-t border-rule pt-4">
            <Button variant="quiet" onClick={() => setModalOpen(false)} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={saving}>
              {editing ? 'Save changes' : 'Add clinic'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
