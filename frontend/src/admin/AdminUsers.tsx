import { UserPlus } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ConfirmModal } from '../components/ConfirmModal';
import { EmptyState } from '../components/EmptyState';
import { ErrorBanner } from '../components/ErrorBanner';
import { Modal } from '../components/Modal';
import { Pagination } from '../components/Pagination';
import { StatusPill } from '../components/StatusPill';
import { useAuth } from '../context/AuthContext';
import {
  assignUserClinic,
  fetchAdminClinics,
  fetchAdminUsers,
  provisionClinicStaff,
  updateAdminUserStatus,
  type AdminUserRecord,
} from '../services/admin.service';
import { getApiErrorMessage } from '../services/api';
import type { ClinicRecord, PaginationMeta } from '../services/types';

export function AdminUsers() {
  const { user: currentUser } = useAuth();
  const [roleFilter, setRoleFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const [users, setUsers] = useState<AdminUserRecord[]>([]);
  const [clinics, setClinics] = useState<ClinicRecord[]>([]);
  const [pagination, setPagination] = useState<PaginationMeta>({
    page: 1,
    limit: 20,
    total: 0,
    totalPages: 1,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [clinicId, setClinicId] = useState('');
  const [saving, setSaving] = useState(false);

  const [statusTarget, setStatusTarget] = useState<{
    user: AdminUserRecord;
    nextStatus: 'ACTIVE' | 'SUSPENDED';
  } | null>(null);
  const [statusUpdating, setStatusUpdating] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [userRes, clinicRes] = await Promise.all([
        fetchAdminUsers({
          page,
          limit: 20,
          role: roleFilter || undefined,
          status: statusFilter || undefined,
          search: search.trim() || undefined,
        }),
        fetchAdminClinics({ page: 1, limit: 50 }),
      ]);
      setUsers(userRes.items);
      setPagination(userRes.pagination);
      setClinics(clinicRes.items);
      if (!clinicId && clinicRes.items[0]) setClinicId(clinicRes.items[0]._id);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to load users.'));
    } finally {
      setLoading(false);
    }
  }, [page, roleFilter, statusFilter, search, clinicId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleProvisionStaff = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await provisionClinicStaff({
        name,
        email,
        phone: phone.trim() || undefined,
        password,
        clinicId,
      });
      setModalOpen(false);
      setName('');
      setEmail('');
      setPhone('');
      setPassword('');
      await loadData();
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to provision clinic staff account.'));
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmStatus = async () => {
    if (!statusTarget) return;
    setStatusUpdating(true);
    setError(null);
    try {
      await updateAdminUserStatus(statusTarget.user._id, statusTarget.nextStatus);
      setStatusTarget(null);
      await loadData();
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to update account status.'));
    } finally {
      setStatusUpdating(false);
    }
  };

  const handleClinicAssign = async (userId: string, nextClinicId: string) => {
    setError(null);
    try {
      await assignUserClinic(userId, nextClinicId);
      await loadData();
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to assign clinic.'));
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Users & Staff</h1>
          <p className="mt-1 text-sm text-slate-600">
            Provision authorized clinic staff accounts and manage account status. Public
            registration remains PATIENT-only.
          </p>
        </div>
        <button
          type="button"
          disabled={clinics.length === 0}
          onClick={() => setModalOpen(true)}
          className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
        >
          <UserPlus className="h-4 w-4" />
          Provision Clinic Staff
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
          placeholder="Search name or email..."
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm sm:w-64"
        />
        <select
          aria-label="Filter by role"
          value={roleFilter}
          onChange={(e) => {
            setRoleFilter(e.target.value);
            setPage(1);
          }}
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
        >
          <option value="">All roles</option>
          <option value="PATIENT">PATIENT</option>
          <option value="CLINIC_STAFF">CLINIC_STAFF</option>
          <option value="ADMIN">ADMIN</option>
        </select>
        <select
          aria-label="Filter by status"
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value);
            setPage(1);
          }}
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
        >
          <option value="">All statuses</option>
          <option value="ACTIVE">ACTIVE</option>
          <option value="SUSPENDED">SUSPENDED</option>
          <option value="PENDING">PENDING</option>
        </select>
      </div>

      {error && <ErrorBanner message={error} onRetry={loadData} />}

      {loading ? (
        <div className="h-56 animate-pulse rounded-xl border border-slate-200 bg-white" />
      ) : users.length === 0 ? (
        <EmptyState title="No users found" description="Adjust filters to view user accounts." />
      ) : (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-5 py-3">User</th>
                  <th className="px-5 py-3">Role</th>
                  <th className="px-5 py-3">Assigned Clinic</th>
                  <th className="px-5 py-3">Status</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {users.map((u) => {
                  const isSelf = currentUser?.id === u._id;
                  return (
                    <tr key={u._id}>
                      <td className="px-5 py-3">
                        <p className="font-medium text-slate-900">{u.name}</p>
                        <p className="text-xs text-slate-500">{u.email}</p>
                      </td>
                      <td className="px-5 py-3">
                        <StatusPill
                          label={u.role}
                          tone={u.role === 'ADMIN' ? 'info' : 'neutral'}
                        />
                      </td>
                      <td className="px-5 py-3 text-xs text-slate-600">
                        {u.role === 'CLINIC_STAFF' ? (
                          <select
                            aria-label={`Assign clinic for ${u.name}`}
                            value={u.clinicId?._id ?? ''}
                            onChange={(e) => void handleClinicAssign(u._id, e.target.value)}
                            className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs"
                          >
                            <option value="" disabled>
                              Unassigned
                            </option>
                            {clinics.map((c) => (
                              <option key={c._id} value={c._id}>
                                {c.name}
                              </option>
                            ))}
                          </select>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="px-5 py-3">
                        <StatusPill
                          label={u.status}
                          tone={
                            u.status === 'ACTIVE'
                              ? 'ok'
                              : u.status === 'SUSPENDED'
                                ? 'error'
                                : 'warn'
                          }
                        />
                      </td>
                      <td className="px-5 py-3 text-right">
                        {!isSelf && (
                          <button
                            type="button"
                            onClick={() =>
                              setStatusTarget({
                                user: u,
                                nextStatus: u.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE',
                              })
                            }
                            className={`rounded-lg border px-3 py-1 text-xs font-medium ${
                              u.status === 'ACTIVE'
                                ? 'border-red-200 text-red-700 hover:bg-red-50'
                                : 'border-emerald-200 text-emerald-700 hover:bg-emerald-50'
                            }`}
                          >
                            {u.status === 'ACTIVE' ? 'Suspend' : 'Activate'}
                          </button>
                        )}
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
        open={modalOpen}
        title="Provision Clinic Staff Account"
        onClose={() => setModalOpen(false)}
      >
        <form onSubmit={handleProvisionStaff} className="space-y-4">
          <div>
            <label htmlFor="s-name" className="block text-sm font-medium text-slate-700">
              Full Name
            </label>
            <input
              id="s-name"
              required
              minLength={2}
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label htmlFor="s-email" className="block text-sm font-medium text-slate-700">
              Email Address
            </label>
            <input
              id="s-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label htmlFor="s-phone" className="block text-sm font-medium text-slate-700">
              Phone (optional)
            </label>
            <input
              id="s-phone"
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label htmlFor="s-clinic" className="block text-sm font-medium text-slate-700">
              Assigned Clinic
            </label>
            <select
              id="s-clinic"
              required
              value={clinicId}
              onChange={(e) => setClinicId(e.target.value)}
              className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              {clinics.map((c) => (
                <option key={c._id} value={c._id}>
                  {c.name} ({c.verificationStatus})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="s-pw" className="block text-sm font-medium text-slate-700">
              Initial Password
            </label>
            <input
              id="s-pw"
              type="password"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
            <p className="mt-1 text-xs text-slate-500">
              Min 8 characters with at least one letter and one number. Hashed immediately with
              bcrypt.
            </p>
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
              {saving ? 'Creating...' : 'Create Staff Account'}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmModal
        open={Boolean(statusTarget)}
        title={
          statusTarget?.nextStatus === 'SUSPENDED' ? 'Suspend account' : 'Activate account'
        }
        message={
          statusTarget
            ? statusTarget.nextStatus === 'SUSPENDED'
              ? `Suspend ${statusTarget.user.email}? Active refresh tokens will be revoked immediately.`
              : `Reactivate ${statusTarget.user.email}?`
            : ''
        }
        confirmLabel={statusTarget?.nextStatus === 'SUSPENDED' ? 'Suspend' : 'Activate'}
        tone={statusTarget?.nextStatus === 'SUSPENDED' ? 'danger' : 'primary'}
        loading={statusUpdating}
        onConfirm={() => void handleConfirmStatus()}
        onClose={() => setStatusTarget(null)}
      />
    </div>
  );
}
