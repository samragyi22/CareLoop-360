import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CareAnalyticsPanel } from '../components/CareAnalyticsPanel';
import { ErrorBanner } from '../components/ErrorBanner';
import { PageHeader, Sheet, Spinner, Tally } from '../components/ui';
import { getApiErrorMessage } from '../services/api';
import { fetchAdminOverview, type AdminOverviewData } from '../services/admin.service';
import { fetchAdminAnalytics } from '../services/care.service';
import { formatDayTime } from '../utils/format';
import { actionLabel } from './AdminAuditLogs';

const ROLE_LABEL: Record<string, string> = {
  PATIENT: 'Patient',
  CLINIC_STAFF: 'Clinic staff',
  ADMIN: 'Administrator',
};

const RECORD_LABEL: Record<string, string> = {
  USER: 'An account',
  APPOINTMENT: 'An appointment',
  ESCALATION: 'A queue item',
  OUTREACH: 'A clinic call',
  HEALTH_UPDATE: 'A health update',
  VOICE_SESSION: 'A call',
  CONSENT: 'A consent',
  CAREGIVER: 'A caregiver',
  CLINIC: 'A clinic',
  DOCTOR: 'A doctor',
  SERVICE: 'A service',
  AVAILABILITY: 'Consulting hours',
  TASK: 'A task',
  ROUTE: 'A page',
  TOOL: 'An assistant action',
};

export function AdminHome() {
  const [data, setData] = useState<AdminOverviewData | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await fetchAdminOverview());
      setError(null);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Could not load the overview.'));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow="Across every clinic"
        title="Overview"
        lede="Who is on CareLoop, how much of the work it is carrying, and what it handed to people."
      />
      {error && <ErrorBanner message={error} onRetry={() => void load()} />}
      {!data ? (
        <Spinner label="Adding up" />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-x-6 gap-y-6 md:grid-cols-4">
            <Tally
              label="Clinics"
              value={data.counts.clinics}
              tone={data.counts.pendingClinics > 0 ? 'alert' : 'plain'}
              note={
                data.counts.pendingClinics > 0 ? (
                  <Link to="/admin/clinics" className="link">
                    {data.counts.pendingClinics} waiting to be verified
                  </Link>
                ) : (
                  `${data.counts.verifiedClinics} verified`
                )
              }
            />
            <Tally
              label="People"
              value={data.counts.users}
              note={`${data.counts.patients} patients · ${data.counts.clinicStaff} staff · ${data.counts.admins} admin`}
            />
            <Tally label="Doctors" value={data.counts.doctors} note={`${data.counts.services} services offered`} />
            <Tally
              label="Appointments"
              value={data.counts.appointments}
              note={`${data.counts.pendingAppointments} waiting for a clinic to confirm`}
            />
          </div>

          <CareAnalyticsPanel title="CareLoop across all clinics" load={fetchAdminAnalytics} />

          <Sheet
            title="Latest activity"
            action={
              <Link to="/admin/audit-logs" className="link">
                Full audit log
              </Link>
            }
            flush
          >
            {data.recentAuditLogs.length === 0 ? (
              <p className="px-5 py-6 text-ink-3">Nothing has been recorded yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="ledger">
                  <thead>
                    <tr>
                      <th>When</th>
                      <th>Who</th>
                      <th>What happened</th>
                      <th>To</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.recentAuditLogs.slice(0, 10).map((entry) => (
                      <tr key={entry._id}>
                        <td className="num whitespace-nowrap text-sm text-ink-2">{formatDayTime(entry.createdAt)}</td>
                        <td>{entry.actorRole ? (ROLE_LABEL[entry.actorRole] ?? entry.actorRole) : 'CareLoop'}</td>
                        <td>{actionLabel(entry.action)}</td>
                        <td className="text-ink-3">
                          {entry.resourceType ? (RECORD_LABEL[entry.resourceType] ?? '—') : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Sheet>
        </>
      )}
    </div>
  );
}
