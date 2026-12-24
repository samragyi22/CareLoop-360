import { useCallback, useEffect, useState } from 'react';
import { EmptyState } from '../components/EmptyState';
import { ErrorBanner } from '../components/ErrorBanner';
import { Pagination } from '../components/Pagination';
import { Button, Field, PageHeader, Select, Sheet, Spinner } from '../components/ui';
import { fetchAdminAuditLogs, type AdminAuditEntry } from '../services/admin.service';
import { getApiErrorMessage } from '../services/api';
import type { PaginationMeta } from '../services/types';
import { formatDayTime } from '../utils/format';

// The log is filed under short codes. Each choice here matches the part of the code that a
// group of entries shares, which is what the server searches on.
const AREAS: Array<{ value: string; label: string }> = [
  { value: 'AUTH_', label: 'Signing in and out' },
  { value: 'ACCESS_DENIED', label: 'Access denied' },
  { value: 'APPOINTMENT_', label: 'Appointments' },
  { value: 'VOICE_SESSION', label: 'Calls with CareLoop' },
  { value: 'OUTREACH_', label: 'Calls from a clinic' },
  { value: 'ESCALATION_', label: 'Escalations' },
  { value: 'HEALTH_UPDATE_', label: 'Patient health updates' },
  { value: 'CONSENT_', label: 'Consent' },
  { value: 'CAREGIVER_', label: 'Caregivers' },
  { value: 'PATIENT_PROFILE', label: 'Patient details' },
  { value: 'CLINIC_', label: 'Clinics and their staff' },
  { value: 'DOCTOR_', label: 'Doctors' },
  { value: 'SERVICE_', label: 'Services' },
  { value: 'AVAILABILITY_', label: 'Consulting hours' },
  { value: 'TASK_', label: 'Front-desk tasks' },
  { value: 'USER_STATUS', label: 'Accounts suspended or reactivated' },
];

// Entries whose code does not read well once the underscores are taken out.
const ACTION_LABEL: Record<string, string> = {
  AUTH_LOGIN: 'Signed in',
  AUTH_LOGIN_FAILED: 'Sign-in failed',
  AUTH_LOGOUT: 'Signed out',
  AUTH_REGISTER: 'Account created',
  AUTH_REFRESH: 'Sign-in renewed',
  AUTH_REFRESH_REUSE_DETECTED: 'Old sign-in reused, session closed',
  ACCESS_DENIED: 'Access denied',
  TOOL_ACCESS_DENIED: 'Assistant stopped from doing this',
  VOICE_WS_AUTH_REJECTED: 'Call refused, not signed in',
  VOICE_SESSION_STARTED: 'Call with CareLoop started',
  VOICE_SESSION_ENDED: 'Call with CareLoop ended',
  ADMIN_CREATED_BY_SCRIPT: 'Administrator account set up',
  USER_STATUS_UPDATED: 'Account suspended or reactivated',
  CLINIC_UPDATED: 'Clinic details changed',
  CLINIC_VERIFICATION_UPDATED: 'Clinic verification changed',
  CLINIC_STAFF_PROVISIONED: 'Clinic staff account created',
  CLINIC_STAFF_REASSIGNED: 'Clinic staff moved to another clinic',
  APPOINTMENT_PENDING: 'Appointment put under review',
  APPOINTMENT_REJECTED: 'Appointment declined',
  APPOINTMENT_RESCHEDULED: 'Appointment moved',
  APPOINTMENT_RESCHEDULED_BY_CLINIC: 'Appointment moved by the clinic',
  APPOINTMENT_COMPLETED: 'Patient seen',
  APPOINTMENT_NO_SHOW: 'Patient did not come',
  OUTREACH_CREATED: 'Clinic call scheduled',
  OUTREACH_DELIVERED: 'Clinic call delivered',
  OUTREACH_MISSED: 'Clinic call not answered',
  OUTREACH_DECLINED: 'Clinic call declined',
  OUTREACH_CANCELLED: 'Clinic call withdrawn',
  OUTREACH_RETRIED: 'Clinic call tried again',
  ESCALATION_CREATED: 'Escalation raised',
  ESCALATION_RESPONDED: 'Escalation answered',
  ESCALATION_STATUS_UPDATED: 'Escalation marked',
  AVAILABILITY_CREATED: 'Consulting hours added',
  AVAILABILITY_UPDATED: 'Consulting hours changed',
  AVAILABILITY_DELETED: 'Consulting hours removed',
  CAREGIVER_AUTHORIZED: 'Caregiver given access',
  CAREGIVER_REVOKED: 'Caregiver access removed',
  CONSENT_UPDATED: 'Consent changed',
  DOCTOR_UPDATED: 'Doctor details changed',
  SERVICE_UPDATED: 'Service changed',
  PATIENT_PROFILE_UPDATED: 'Patient details changed',
  TASK_STATUS_UPDATED: 'Task ticked off or reopened',
};

// Refusals and failed sign-ins are what an administrator scans this page for.
const WORTH_A_LOOK = new Set([
  'ACCESS_DENIED',
  'TOOL_ACCESS_DENIED',
  'AUTH_LOGIN_FAILED',
  'AUTH_REFRESH_REUSE_DETECTED',
  'VOICE_WS_AUTH_REJECTED',
]);

const ROLE_LABEL: Record<string, string> = {
  PATIENT: 'Patient',
  CLINIC_STAFF: 'Clinic staff',
  ADMIN: 'Administrator',
};

const RECORD_LABEL: Record<string, string> = {
  APPOINTMENT: 'Appointment',
  AVAILABILITY: 'Consulting hours',
  CAREGIVER: 'Caregiver',
  CLINIC: 'Clinic',
  CONSENT: 'Consent',
  DOCTOR: 'Doctor',
  ESCALATION: 'Escalation',
  HEALTH_UPDATE: 'Health update',
  OUTREACH: 'Clinic call',
  PATIENT: 'Patient',
  REFRESH_TOKEN: 'Sign-in',
  ROUTE: 'Tried to open',
  SERVICE: 'Service',
  TASK: 'Task',
  TOOL: 'Tried to',
  USER: 'Account',
  VOICE_SESSION: 'Call',
};

// "APPOINTMENT_REQUESTED" -> "Appointment requested"
function sentenceCase(code: string): string {
  const words = code.replace(/_/g, ' ').trim().toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function actionLabel(code: string): string {
  return ACTION_LABEL[code] ?? sentenceCase(code);
}

// What the entry points at. Record numbers are long, so the last eight characters stand in for
// the whole thing; a refused page or assistant action is spelled out.
function recordRef(type: string | null, id: string | null): string | null {
  if (!id) return null;
  if (type === 'ROUTE') return id.replace(/^[A-Z]+\s+/, '').split('?')[0];
  if (type === 'TOOL') return id.replace(/_/g, ' ');
  return id.length > 10 ? `…${id.slice(-8)}` : id;
}

function addressLabel(address: string | null | undefined): string | null {
  if (!address) return null;
  if (address === '::1' || address === '127.0.0.1' || address === '::ffff:127.0.0.1') return 'This server';
  return address.replace(/^::ffff:/, '');
}

export function AdminAuditLogs() {
  const [actionFilter, setActionFilter] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<AdminAuditEntry[]>([]);
  const [pagination, setPagination] = useState<PaginationMeta>({
    page: 1,
    limit: 25,
    total: 0,
    totalPages: 1,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchAdminAuditLogs({
        page,
        limit: 25,
        action: actionFilter.trim() || undefined,
        actorRole: roleFilter || undefined,
      });
      setItems(res.items);
      setPagination(res.pagination);
    } catch (err) {
      setError(getApiErrorMessage(err, 'We could not open the audit log.'));
    } finally {
      setLoading(false);
    }
  }, [page, actionFilter, roleFilter]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const filtering = Boolean(actionFilter || roleFilter);
  const clearFilters = () => {
    setActionFilter('');
    setRoleFilter('');
    setPage(1);
  };

  return (
    <div>
      <PageHeader
        eyebrow="Written automatically"
        title="Audit log"
        lede="A running record of who did what: sign-ins, bookings, changes to clinics, and every time someone was refused access."
      />

      <div className="mb-4 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="grid w-full grid-cols-1 gap-3 sm:flex sm:w-auto sm:items-end">
          <Field label="Show" className="sm:w-64">
            <Select
              value={actionFilter}
              onChange={(e) => {
                setActionFilter(e.target.value);
                setPage(1);
              }}
            >
              <option value="">Everything</option>
              {AREAS.map((area) => (
                <option key={area.value} value={area.value}>
                  {area.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Done by" className="sm:w-44">
            <Select
              value={roleFilter}
              onChange={(e) => {
                setRoleFilter(e.target.value);
                setPage(1);
              }}
            >
              <option value="">Anyone</option>
              <option value="PATIENT">Patients</option>
              <option value="CLINIC_STAFF">Clinic staff</option>
              <option value="ADMIN">Administrators</option>
            </Select>
          </Field>
        </div>
        {!loading && items.length > 0 && (
          <p className="pb-1 text-sm text-ink-3">
            <span className="num text-ink">{pagination.total}</span>{' '}
            {pagination.total === 1 ? 'entry' : 'entries'}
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
        <Spinner label="Opening the log" />
      ) : items.length === 0 ? (
        filtering ? (
          <EmptyState
            title="Nothing in the log for that"
            description="No entry matches what you chose. Try a wider search."
            action={<Button onClick={clearFilters}>Show everything</Button>}
          />
        ) : (
          <EmptyState
            title="The log is empty"
            description="Sign-ins, bookings and changes are written here as they happen."
          />
        )
      ) : (
        <Sheet flush className={`transition-opacity ${loading ? 'opacity-60' : ''}`}>
          <div className="overflow-x-auto" aria-busy={loading}>
            <table className="ledger">
              <thead>
                <tr>
                  <th>When</th>
                  <th>What happened</th>
                  <th>Done by</th>
                  <th>About</th>
                  <th>From</th>
                </tr>
              </thead>
              <tbody>
                {items.map((entry) => {
                  const ref = recordRef(entry.resourceType, entry.resourceId);
                  const address = addressLabel(entry.ipAddress);
                  return (
                    <tr key={entry._id}>
                      <td
                        className="num whitespace-nowrap text-sm text-ink-2"
                        title={new Date(entry.createdAt).toLocaleString('en-IN')}
                      >
                        {formatDayTime(entry.createdAt)}
                      </td>
                      <td
                        className={`min-w-[13rem] ${
                          WORTH_A_LOOK.has(entry.action) ? 'font-semibold text-signal-deep' : 'text-ink'
                        }`}
                      >
                        {actionLabel(entry.action)}
                      </td>
                      <td className="whitespace-nowrap text-ink-2">
                        {entry.actorRole ? (
                          (ROLE_LABEL[entry.actorRole] ?? sentenceCase(entry.actorRole))
                        ) : (
                          <span className="text-ink-3">—</span>
                        )}
                      </td>
                      <td className="whitespace-nowrap text-ink-2">
                        {entry.resourceType ? (
                          <>
                            {RECORD_LABEL[entry.resourceType] ?? sentenceCase(entry.resourceType)}
                            {ref && (
                              <span className="num ml-2 text-xs text-ink-3" title={entry.resourceId ?? undefined}>
                                {ref}
                              </span>
                            )}
                          </>
                        ) : (
                          <span className="text-ink-3">—</span>
                        )}
                      </td>
                      <td className="whitespace-nowrap text-sm text-ink-3">
                        {address ? (
                          <span className={address === 'This server' ? '' : 'num'} title={entry.ipAddress ?? undefined}>
                            {address}
                          </span>
                        ) : (
                          '—'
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
    </div>
  );
}
