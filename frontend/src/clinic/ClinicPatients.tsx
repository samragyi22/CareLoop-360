import { useCallback, useEffect, useState } from 'react';
import { EmptyState } from '../components/EmptyState';
import { ErrorBanner } from '../components/ErrorBanner';
import { Pagination } from '../components/Pagination';
import { StatusPill } from '../components/StatusPill';
import { getApiErrorMessage } from '../services/api';
import { fetchClinicPatients, type ClinicPatientRow } from '../services/clinic.service';
import type { PaginationMeta } from '../services/types';

export function ClinicPatients() {
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<ClinicPatientRow[]>([]);
  const [pagination, setPagination] = useState<PaginationMeta>({
    page: 1,
    limit: 20,
    total: 0,
    totalPages: 1,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchClinicPatients(page);
      setItems(res.items);
      setPagination(res.pagination);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to load clinic patients.'));
    } finally {
      setLoading(false);
    }
  }, [page]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Patients</h1>
        <p className="mt-1 text-sm text-slate-600">
          Shows only patients who have requested or completed an appointment with your clinic,
          along with communication preferences and consent status. Outbound calls begin in Phase 5.
        </p>
      </div>

      {error && <ErrorBanner message={error} onRetry={loadData} />}

      {loading ? (
        <div className="h-48 animate-pulse rounded-xl border border-slate-200 bg-white" />
      ) : items.length === 0 ? (
        <EmptyState
          title="No associated patients yet"
          description="Patients appear here only after submitting an appointment request with your clinic."
        />
      ) : (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-5 py-3">Patient</th>
                  <th className="px-5 py-3">Language / TZ</th>
                  <th className="px-5 py-3">Preferences</th>
                  <th className="px-5 py-3">Consents</th>
                  <th className="px-5 py-3">Visits</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((row) => (
                  <tr key={row.patient._id}>
                    <td className="px-5 py-3">
                      <p className="font-medium text-slate-900">{row.patient.userId?.name}</p>
                      <p className="text-xs text-slate-500">
                        {row.patient.userId?.phone || row.patient.userId?.email}
                      </p>
                    </td>
                    <td className="px-5 py-3 text-xs text-slate-600">
                      <div>{row.patient.preferredLanguage.toUpperCase()}</div>
                      <div className="text-slate-400">{row.patient.timezone}</div>
                    </td>
                    <td className="px-5 py-3">
                      <div className="flex flex-wrap gap-1">
                        {row.patient.communicationPreferences.voiceCalls && (
                          <StatusPill label="Voice" tone="info" />
                        )}
                        {row.patient.communicationPreferences.email && (
                          <StatusPill label="Email" tone="neutral" />
                        )}
                        {row.patient.communicationPreferences.sms && (
                          <StatusPill label="SMS" tone="neutral" />
                        )}
                      </div>
                    </td>
                    <td className="px-5 py-3">
                      {row.consents.length === 0 ? (
                        <span className="text-xs text-slate-400">None recorded</span>
                      ) : (
                        <div className="flex flex-wrap gap-1">
                          {row.consents.map((c) => (
                            <StatusPill
                              key={c._id}
                              label={`${c.consentPurpose.split('_')[0]}: ${c.status}`}
                              tone={
                                c.status === 'GRANTED'
                                  ? 'ok'
                                  : c.status === 'REVOKED'
                                    ? 'error'
                                    : 'neutral'
                              }
                            />
                          ))}
                        </div>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-5 py-3 text-xs text-slate-600">
                      <div className="font-medium text-slate-900">{row.appointmentCount}</div>
                      <div className="text-slate-400">
                        Last {new Date(row.latestAppointmentDate).toLocaleDateString()}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination pagination={pagination} onPageChange={setPage} />
        </div>
      )}
    </div>
  );
}
