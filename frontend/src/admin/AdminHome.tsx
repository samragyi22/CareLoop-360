import { ArrowRight } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ErrorBanner } from '../components/ErrorBanner';
import { fetchAdminOverview, type AdminOverviewData } from '../services/admin.service';
import { getApiErrorMessage } from '../services/api';

export function AdminHome() {
  const [data, setData] = useState<AdminOverviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await fetchAdminOverview());
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to load system overview.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const statCards = data
    ? [
        { label: 'Total Users', value: data.counts.users, hint: `${data.counts.patients} patients, ${data.counts.clinicStaff} staff, ${data.counts.admins} admin` },
        { label: 'Clinics', value: data.counts.clinics, hint: `${data.counts.verifiedClinics} verified, ${data.counts.pendingClinics} pending` },
        { label: 'Doctors / Services', value: `${data.counts.doctors} / ${data.counts.services}`, hint: 'Registered across all clinics' },
        { label: 'Appointments', value: data.counts.appointments, hint: `${data.counts.pendingAppointments} requested or pending` },
      ]
    : [];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">System Overview</h1>
        <p className="mt-1 text-sm text-slate-600">
          Real-time platform metrics and recent security audit events from MongoDB.
        </p>
      </div>

      {error && <ErrorBanner message={error} onRetry={loadData} />}

      {loading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-28 animate-pulse rounded-xl border border-slate-200 bg-white" />
          ))}
        </div>
      ) : (
        data && (
          <>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {statCards.map((card) => (
                <div key={card.label} className="rounded-xl border border-slate-200 bg-white p-5">
                  <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
                    {card.label}
                  </p>
                  <p className="mt-2 text-3xl font-semibold text-slate-900">{card.value}</p>
                  <p className="mt-1 text-xs text-slate-500">{card.hint}</p>
                </div>
              ))}
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <Link
                to="/admin/clinics"
                className="flex items-center justify-between rounded-xl border border-slate-200 bg-white p-5 hover:border-slate-300"
              >
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">Manage Clinics</h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Create clinics and review verification statuses.
                  </p>
                </div>
                <ArrowRight className="h-4 w-4 text-slate-400" />
              </Link>
              <Link
                to="/admin/users"
                className="flex items-center justify-between rounded-xl border border-slate-200 bg-white p-5 hover:border-slate-300"
              >
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">Provision Clinic Staff</h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Create authorized clinic staff accounts and manage status.
                  </p>
                </div>
                <ArrowRight className="h-4 w-4 text-slate-400" />
              </Link>
            </div>

            <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
              <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
                <h2 className="text-base font-semibold text-slate-900">Recent Audit Log</h2>
                <Link
                  to="/admin/audit-logs"
                  className="text-xs font-medium text-teal-700 hover:underline"
                >
                  View all
                </Link>
              </div>
              {data.recentAuditLogs.length === 0 ? (
                <p className="px-6 py-8 text-sm text-slate-500">No audit events recorded yet.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="min-w-full divide-y divide-slate-200 text-sm">
                    <thead className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
                      <tr>
                        <th className="px-6 py-3">Action</th>
                        <th className="px-6 py-3">Role</th>
                        <th className="px-6 py-3">Resource</th>
                        <th className="px-6 py-3">Timestamp</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {data.recentAuditLogs.map((entry) => (
                        <tr key={entry._id}>
                          <td className="whitespace-nowrap px-6 py-3 font-medium text-slate-900">
                            {entry.action}
                          </td>
                          <td className="whitespace-nowrap px-6 py-3 text-slate-600">
                            {entry.actorRole ?? '—'}
                          </td>
                          <td className="whitespace-nowrap px-6 py-3 text-slate-600">
                            {entry.resourceType ?? '—'}
                          </td>
                          <td className="whitespace-nowrap px-6 py-3 text-slate-500">
                            {new Date(entry.createdAt).toLocaleString()}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </>
        )
      )}
    </div>
  );
}
