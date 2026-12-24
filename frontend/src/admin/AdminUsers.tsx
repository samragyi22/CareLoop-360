import { UserPlus } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ConfirmModal } from '../components/ConfirmModal';
import { EmptyState } from '../components/EmptyState';
import { ErrorBanner } from '../components/ErrorBanner';
import { Modal } from '../components/Modal';
import { Pagination } from '../components/Pagination';
import { StatusPill, type BadgeTone } from '../components/StatusPill';
import { Button, Field, Input, PageHeader, Select, Sheet, Spinner } from '../components/ui';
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
import { formatDay } from '../utils/format';

const ROLE_LABEL: Record<AdminUserRecord['role'], string> = {
  PATIENT: 'Patient',
  CLINIC_STAFF: 'Clinic staff',
  ADMIN: 'Administrator',
};

const ACCOUNT: Record<AdminUserRecord['status'], { label: string; tone: BadgeTone }> = {
  ACTIVE: { label: 'Active', tone: 'ok' },
  SUSPENDED: { label: 'Suspended', tone: 'error' },
  PENDING: { label: 'Pending', tone: 'warn' },
};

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
  // A failed save is reported inside the form, where the person is looking.
  const [formError, setFormError] = useState<string | null>(null);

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
      setError(getApiErrorMessage(err, 'We could not open the list of people.'));
    } finally {
      setLoading(false);
    }
  }, [page, roleFilter, statusFilter, search, clinicId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const openAddStaff = () => {
    setFormError(null);
    setModalOpen(true);
  };

  const handleProvisionStaff = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFormError(null);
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
      setFormError(getApiErrorMessage(err, 'We could not create this account.'));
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
      setStatusTarget(null);
      setError(getApiErrorMessage(err, 'We could not change this account.'));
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
      setError(getApiErrorMessage(err, 'We could not move this person to that clinic.'));
    }
  };

  const filtering = Boolean(search.trim() || roleFilter || statusFilter);
  const clearFilters = () => {
    setSearch('');
    setRoleFilter('');
    setStatusFilter('');
    setPage(1);
  };

  const suspending = statusTarget?.nextStatus === 'SUSPENDED';
  // An account that was never switched on is activated; one that was suspended is reactivated.
  const switchOn = statusTarget?.user.status === 'SUSPENDED' ? 'Reactivate' : 'Activate';

  return (
    <div>
      <PageHeader
        eyebrow="Accounts"
        title="People"
        lede="Everyone who can sign in to CareLoop. Patients create their own accounts; clinic staff are added here."
        actions={
          <Button
            variant="primary"
            icon={<UserPlus className="h-4 w-4" aria-hidden="true" />}
            disabled={clinics.length === 0}
            title={clinics.length === 0 ? 'Add a clinic first, so there is somewhere for them to work.' : undefined}
            onClick={openAddStaff}
          >
            Add clinic staff
          </Button>
        }
      />

      <div className="mb-4 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="grid w-full grid-cols-2 gap-3 sm:flex sm:w-auto sm:items-end">
          <Field label="Find a person" className="col-span-2 sm:w-64">
            <Input
              type="search"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Name or email"
              className="[&::-webkit-search-cancel-button]:cursor-pointer [&::-webkit-search-cancel-button]:grayscale"
            />
          </Field>
          <Field label="Role" className="sm:w-44">
            <Select
              value={roleFilter}
              onChange={(e) => {
                setRoleFilter(e.target.value);
                setPage(1);
              }}
            >
              <option value="">Everyone</option>
              <option value="PATIENT">Patients</option>
              <option value="CLINIC_STAFF">Clinic staff</option>
              <option value="ADMIN">Administrators</option>
            </Select>
          </Field>
          <Field label="Account" className="sm:w-40">
            <Select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
            >
              <option value="">Any status</option>
              <option value="ACTIVE">Active</option>
              <option value="SUSPENDED">Suspended</option>
              <option value="PENDING">Pending</option>
            </Select>
          </Field>
        </div>
        {!loading && users.length > 0 && (
          <p className="pb-1 text-sm text-ink-3">
            <span className="num text-ink">{pagination.total}</span>{' '}
            {pagination.total === 1 ? 'person' : 'people'}
            {filtering ? ' found' : ''}
          </p>
        )}
      </div>

      {error && (
        <div className="mb-4">
          <ErrorBanner message={error} onRetry={loadData} />
        </div>
      )}

      {loading && users.length === 0 ? (
        <Spinner label="Looking up accounts" />
      ) : users.length === 0 ? (
        filtering ? (
          <EmptyState
            title="No one matches that"
            description="Check the spelling, or look across every role and account status."
            action={<Button onClick={clearFilters}>Show everyone</Button>}
          />
        ) : (
          <EmptyState
            title="No accounts yet"
            description="Patients appear here when they register. Clinic staff appear when you add them."
          />
        )
      ) : (
        <Sheet flush className={`transition-opacity ${loading ? 'opacity-60' : ''}`}>
          <div className="overflow-x-auto" aria-busy={loading}>
            <table className="ledger">
              <thead>
                <tr>
                  <th>Person</th>
                  <th>Role</th>
                  <th>Works at</th>
                  <th>Joined</th>
                  <th>Account</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {users.map((u) => {
                  const isSelf = currentUser?.id === u._id;
                  const account = ACCOUNT[u.status] ?? { label: u.status, tone: 'neutral' as BadgeTone };
                  // A staff member's clinic may sit beyond the first fifty we fetched.
                  const nextStep =
                    u.status === 'ACTIVE' ? 'Suspend' : u.status === 'SUSPENDED' ? 'Reactivate' : 'Activate';
                  const clinicMissing =
                    u.clinicId && !clinics.some((c) => c._id === u.clinicId?._id) ? u.clinicId : null;
                  return (
                    <tr key={u._id}>
                      <td className="min-w-[13rem]">
                        <p className="font-semibold text-ink">{u.name}</p>
                        <p className="mt-0.5 text-sm text-ink-3">{u.email}</p>
                      </td>
                      <td className="whitespace-nowrap text-ink-2">{ROLE_LABEL[u.role] ?? u.role}</td>
                      <td>
                        {u.role === 'CLINIC_STAFF' ? (
                          <Select
                            aria-label={`Clinic where ${u.name} works`}
                            value={u.clinicId?._id ?? ''}
                            onChange={(e) => void handleClinicAssign(u._id, e.target.value)}
                            className="min-w-[13rem] py-1.5 text-sm"
                          >
                            <option value="" disabled>
                              No clinic yet
                            </option>
                            {clinicMissing && <option value={clinicMissing._id}>{clinicMissing.name}</option>}
                            {clinics.map((c) => (
                              <option key={c._id} value={c._id}>
                                {c.name}
                              </option>
                            ))}
                          </Select>
                        ) : (
                          <span className="text-ink-3">—</span>
                        )}
                      </td>
                      <td className="num whitespace-nowrap text-sm text-ink-2">{formatDay(u.createdAt)}</td>
                      <td>
                        <StatusPill label={account.label} tone={account.tone} />
                      </td>
                      <td className="text-right">
                        {isSelf ? (
                          <span className="whitespace-nowrap text-sm text-ink-3">This is you</span>
                        ) : (
                          <Button
                            small
                            variant={u.status === 'ACTIVE' ? 'quiet' : 'line'}
                            aria-label={`${nextStep} ${u.name}`}
                            onClick={() =>
                              setStatusTarget({
                                user: u,
                                nextStatus: u.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE',
                              })
                            }
                          >
                            {nextStep}
                          </Button>
                        )}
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

      <Modal open={modalOpen} title="Add clinic staff" onClose={() => setModalOpen(false)}>
        <form onSubmit={handleProvisionStaff} className="space-y-4">
          <p className="text-ink-2">
            They will sign in with this email and password, and see only the clinic you choose.
          </p>
          {formError && <ErrorBanner message={formError} />}
          <Field label="Full name">
            <Input required minLength={2} value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Email">
              <Input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
            </Field>
            <Field label="Phone (optional)">
              <Input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
            </Field>
          </div>
          <Field label="Clinic">
            <Select required value={clinicId} onChange={(e) => setClinicId(e.target.value)}>
              {clinics.map((c) => (
                <option key={c._id} value={c._id}>
                  {c.name}
                  {c.verificationStatus === 'VERIFIED' ? '' : ' (not verified yet)'}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="First password" hint="At least 8 characters, with a letter and a number.">
            <Input
              type="password"
              required
              minLength={8}
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </Field>
          <div className="flex justify-end gap-2 border-t border-rule pt-4">
            <Button variant="quiet" onClick={() => setModalOpen(false)} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={saving}>
              Create account
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmModal
        open={Boolean(statusTarget)}
        title={suspending ? 'Suspend this account?' : `${switchOn} this account?`}
        message={
          statusTarget
            ? suspending
              ? `${statusTarget.user.name} (${statusTarget.user.email}) will be signed out straight away and will not be able to sign in again until you reactivate the account.`
              : `${statusTarget.user.name} (${statusTarget.user.email}) will be able to sign in${
                  switchOn === 'Reactivate' ? ' again' : ''
                }.`
            : ''
        }
        confirmLabel={suspending ? 'Suspend account' : `${switchOn} account`}
        tone={suspending ? 'danger' : 'primary'}
        loading={statusUpdating}
        onConfirm={() => void handleConfirmStatus()}
        onClose={() => setStatusTarget(null)}
      />
    </div>
  );
}
