import { useCallback, useEffect, useState } from 'react';
import { EmptyState } from '../components/EmptyState';
import { ErrorBanner } from '../components/ErrorBanner';
import { Pagination } from '../components/Pagination';
import { StatusPill } from '../components/StatusPill';
import { api, getApiErrorMessage } from '../services/api';
import type { PaginatedResult, PaginationMeta } from '../services/types';

interface EscalationItem {
  _id: string;
  patientId: { userId?: { name?: string; phone?: string | null; email?: string } };
  reasonCategory: string;
  urgency: 'LOW' | 'MEDIUM' | 'HIGH' | 'EMERGENCY';
  summary: string;
  status: 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED';
  createdAt: string;
}

export function ClinicEscalations() {
  const [statusFilter, setStatusFilter] = useState('');
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<EscalationItem[]>([]);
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
      const { data } = await api.get<{ success: boolean; data: PaginatedResult<EscalationItem> }>(
        '/clinic/me/escalations',
        { params: { page, limit: 20, status: statusFilter || undefined } }
      );
      setItems(data.data.items);
      setPagination(data.data.pagination);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to load escalations.'));
    } finally {
      setLoading(false);
    }
  }, [page, statusFilter]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const updateStatus = async (id: string, status: 'ACKNOWLEDGED' | 'RESOLVED') => {
    setError(null);
    try {
      await api.patch(`/clinic/me/escalations/${id}`, { status });
      await loadData();
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to update escalation status.'));
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Human Escalations</h1>
        <p className="mt-1 text-sm text-slate-600">
          Requests created during patient voice sessions requiring human staff attention.
        </p>
      </div>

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
        <option value="OPEN">OPEN</option>
        <option value="ACKNOWLEDGED">ACKNOWLEDGED</option>
        <option value="RESOLVED">RESOLVED</option>
      </select>

      {error && <ErrorBanner message={error} onRetry={loadData} />}

      {loading ? (
        <div className="h-48 animate-pulse rounded-xl border border-slate-200 bg-white" />
      ) : items.length === 0 ? (
        <EmptyState
          title="No escalations recorded"
          description="Escalations created for your clinic during voice coordination appear here."
        />
      ) : (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-5 py-3">Patient</th>
                  <th className="px-5 py-3">Category / Urgency</th>
                  <th className="px-5 py-3">Summary</th>
                  <th className="px-5 py-3">Status</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((esc) => (
                  <tr key={esc._id}>
                    <td className="px-5 py-3">
                      <p className="font-medium text-slate-900">
                        {esc.patientId?.userId?.name ?? 'Patient'}
                      </p>
                      <p className="text-xs text-slate-500">
                        {esc.patientId?.userId?.phone || esc.patientId?.userId?.email}
                      </p>
                    </td>
                    <td className="px-5 py-3">
                      <div className="flex flex-col items-start gap-1">
                        <span className="text-xs font-medium text-slate-800">
                          {esc.reasonCategory.replace(/_/g, ' ')}
                        </span>
                        <StatusPill
                          label={esc.urgency}
                          tone={
                            esc.urgency === 'EMERGENCY' || esc.urgency === 'HIGH'
                              ? 'error'
                              : esc.urgency === 'MEDIUM'
                                ? 'warn'
                                : 'neutral'
                          }
                        />
                      </div>
                    </td>
                    <td className="max-w-xs px-5 py-3 text-xs text-slate-700">{esc.summary}</td>
                    <td className="px-5 py-3">
                      <StatusPill
                        label={esc.status}
                        tone={
                          esc.status === 'RESOLVED'
                            ? 'ok'
                            : esc.status === 'ACKNOWLEDGED'
                              ? 'info'
                              : 'warn'
                        }
                      />
                    </td>
                    <td className="space-x-2 whitespace-nowrap px-5 py-3 text-right">
                      {esc.status === 'OPEN' && (
                        <button
                          type="button"
                          onClick={() => void updateStatus(esc._id, 'ACKNOWLEDGED')}
                          className="rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1 text-xs font-medium text-sky-800 hover:bg-sky-100"
                        >
                          Acknowledge
                        </button>
                      )}
                      {esc.status !== 'RESOLVED' && (
                        <button
                          type="button"
                          onClick={() => void updateStatus(esc._id, 'RESOLVED')}
                          className="rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-800 hover:bg-emerald-100"
                        >
                          Resolve
                        </button>
                      )}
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
