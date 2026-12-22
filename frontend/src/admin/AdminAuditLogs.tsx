import { useCallback, useEffect, useState } from 'react';
import { EmptyState } from '../components/EmptyState';
import { ErrorBanner } from '../components/ErrorBanner';
import { Pagination } from '../components/Pagination';
import { fetchAdminAuditLogs, type AdminAuditEntry } from '../services/admin.service';
import { getApiErrorMessage } from '../services/api';
import type { PaginationMeta } from '../services/types';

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
      setError(getApiErrorMessage(err, 'Unable to load audit logs.'));
    } finally {
      setLoading(false);
    }
  }, [page, actionFilter, roleFilter]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Audit Logs</h1>
        <p className="mt-1 text-sm text-slate-600">
          Review authentication events, access denials, clinic updates, and scheduling changes.
        </p>
      </div>

      <div className="flex flex-wrap gap-3">
        <input
          type="search"
          value={actionFilter}
          onChange={(e) => {
            setActionFilter(e.target.value);
            setPage(1);
          }}
          placeholder="Filter action (e.g. CLINIC_)"
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm sm:w-64"
        />
        <select
          aria-label="Filter by actor role"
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
      </div>

      {error && <ErrorBanner message={error} onRetry={loadData} />}

      {loading ? (
        <div className="h-56 animate-pulse rounded-xl border border-slate-200 bg-white" />
      ) : items.length === 0 ? (
        <EmptyState title="No audit logs found" description="Try adjusting the filters above." />
      ) : (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-5 py-3">Action</th>
                  <th className="px-5 py-3">Role</th>
                  <th className="px-5 py-3">Resource</th>
                  <th className="px-5 py-3">IP</th>
                  <th className="px-5 py-3">Timestamp</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((entry) => (
                  <tr key={entry._id}>
                    <td className="whitespace-nowrap px-5 py-3 font-medium text-slate-900">
                      {entry.action}
                    </td>
                    <td className="whitespace-nowrap px-5 py-3 text-xs text-slate-600">
                      {entry.actorRole ?? '—'}
                    </td>
                    <td className="px-5 py-3 text-xs text-slate-600">
                      {entry.resourceType ?? '—'}
                      {entry.resourceId && (
                        <span className="ml-1 font-mono text-[11px] text-slate-400">
                          {entry.resourceId.slice(-8)}
                        </span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-5 py-3 font-mono text-xs text-slate-500">
                      {entry.ipAddress ?? '—'}
                    </td>
                    <td className="whitespace-nowrap px-5 py-3 text-xs text-slate-500">
                      {new Date(entry.createdAt).toLocaleString()}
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
