import { Plus } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { EmptyState } from '../components/EmptyState';
import { ErrorBanner } from '../components/ErrorBanner';
import { Modal } from '../components/Modal';
import { Pagination } from '../components/Pagination';
import { getVerificationTone, StatusPill } from '../components/StatusPill';
import {
  createAdminClinic,
  fetchAdminClinics,
  updateAdminClinic,
} from '../services/admin.service';
import { getApiErrorMessage } from '../services/api';
import type { ClinicRecord, ClinicVerificationStatus, PaginationMeta } from '../services/types';

const STATUSES: ClinicVerificationStatus[] = ['PENDING', 'VERIFIED', 'REJECTED', 'SUSPENDED'];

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
      setError(getApiErrorMessage(err, 'Unable to load clinics.'));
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
    setModalOpen(true);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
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
      setError(getApiErrorMessage(err, 'Unable to save clinic.'));
    } finally {
      setSaving(false);
    }
  };

  const quickUpdateStatus = async (clinic: ClinicRecord, nextStatus: ClinicVerificationStatus) => {
    setError(null);
    try {
      await updateAdminClinic(clinic._id, { verificationStatus: nextStatus });
      await loadData();
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to update verification status.'));
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Clinics</h1>
          <p className="mt-1 text-sm text-slate-600">
            Create clinics and control verification status. Only <strong>VERIFIED</strong> clinics
            accept patient appointment requests.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
        >
          <Plus className="h-4 w-4" />
          Add Clinic
        </button>
      </div>

      <div className="flex flex-wrap gap-3">
        <input
          type="search"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
          placeholder="Search clinic name..."
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm sm:w-64"
        />
        <select
          aria-label="Filter by verification status"
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value);
            setPage(1);
          }}
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
        >
          <option value="">All statuses</option>
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </div>

      {error && <ErrorBanner message={error} onRetry={loadData} />}

      {loading ? (
        <div className="h-56 animate-pulse rounded-xl border border-slate-200 bg-white" />
      ) : items.length === 0 ? (
        <EmptyState
          title="No clinics found"
          description="Create your first clinic to begin onboarding doctors, services, and staff."
        />
      ) : (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-5 py-3">Clinic</th>
                  <th className="px-5 py-3">Location</th>
                  <th className="px-5 py-3">Contact</th>
                  <th className="px-5 py-3">Verification</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((clinic) => (
                  <tr key={clinic._id}>
                    <td className="px-5 py-3 font-medium text-slate-900">{clinic.name}</td>
                    <td className="px-5 py-3 text-xs text-slate-600">
                      {clinic.address.city}, {clinic.address.state}, {clinic.address.country}
                    </td>
                    <td className="px-5 py-3 text-xs text-slate-600">
                      <div>{clinic.contactDetails.email}</div>
                      <div className="text-slate-400">{clinic.contactDetails.phone}</div>
                    </td>
                    <td className="px-5 py-3">
                      <StatusPill
                        label={clinic.verificationStatus}
                        tone={getVerificationTone(clinic.verificationStatus)}
                      />
                    </td>
                    <td className="space-x-2 px-5 py-3 text-right">
                      <select
                        aria-label={`Verification status for ${clinic.name}`}
                        value={clinic.verificationStatus}
                        onChange={(e) =>
                          void quickUpdateStatus(
                            clinic,
                            e.target.value as ClinicVerificationStatus
                          )
                        }
                        className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs"
                      >
                        {STATUSES.map((s) => (
                          <option key={s} value={s}>
                            {s}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => openEdit(clinic)}
                        className="rounded-lg border border-slate-200 px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                      >
                        Edit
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
        title={editing ? 'Edit Clinic' : 'Create Clinic'}
        onClose={() => setModalOpen(false)}
        maxWidthClass="max-w-xl"
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label htmlFor="c-name" className="block text-sm font-medium text-slate-700">
                Clinic Name
              </label>
              <input
                id="c-name"
                required
                minLength={2}
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label htmlFor="c-email" className="block text-sm font-medium text-slate-700">
                Contact Email
              </label>
              <input
                id="c-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label htmlFor="c-phone" className="block text-sm font-medium text-slate-700">
                Contact Phone
              </label>
              <input
                id="c-phone"
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="c-street" className="block text-sm font-medium text-slate-700">
                Street Address
              </label>
              <input
                id="c-street"
                required
                value={street}
                onChange={(e) => setStreet(e.target.value)}
                className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label htmlFor="c-city" className="block text-sm font-medium text-slate-700">
                City
              </label>
              <input
                id="c-city"
                required
                value={city}
                onChange={(e) => setCity(e.target.value)}
                className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label htmlFor="c-state" className="block text-sm font-medium text-slate-700">
                State / Province
              </label>
              <input
                id="c-state"
                required
                value={state}
                onChange={(e) => setState(e.target.value)}
                className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label htmlFor="c-postal" className="block text-sm font-medium text-slate-700">
                Postal Code
              </label>
              <input
                id="c-postal"
                required
                value={postalCode}
                onChange={(e) => setPostalCode(e.target.value)}
                className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label htmlFor="c-country" className="block text-sm font-medium text-slate-700">
                Country
              </label>
              <input
                id="c-country"
                required
                value={country}
                onChange={(e) => setCountry(e.target.value)}
                className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label htmlFor="c-web" className="block text-sm font-medium text-slate-700">
                Website (optional)
              </label>
              <input
                id="c-web"
                value={website}
                onChange={(e) => setWebsite(e.target.value)}
                className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label htmlFor="c-ver" className="block text-sm font-medium text-slate-700">
                Verification Status
              </label>
              <select
                id="c-ver"
                value={verificationStatus}
                onChange={(e) =>
                  setVerificationStatus(e.target.value as ClinicVerificationStatus)
                }
                className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                {STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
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
              className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-60"
            >
              {saving ? 'Saving...' : editing ? 'Save Changes' : 'Create Clinic'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
