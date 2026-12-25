import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CATEGORY_LABEL, URGENCY } from '../clinic/queueLabels';
import { EmptyState } from '../components/EmptyState';
import { ErrorBanner } from '../components/ErrorBanner';
import { Pagination } from '../components/Pagination';
import { Button, Field, PageHeader, Select, Sheet, Spinner, Stamp, type StampTone } from '../components/ui';
import { api, getApiErrorMessage } from '../services/api';
import type { PaginatedResult, PaginationMeta } from '../services/types';
import { formatClock, formatDayTime, formatRelativeDay } from '../utils/format';

type EscalationStatus = 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED';

interface AdminEscalationItem {
  _id: string;
  patientId: { userId?: { name?: string } } | null;
  clinicId: { name?: string } | null;
  acknowledgedByUserId: { name?: string; role?: string } | null;
  reasonCategory: string;
  urgency: 'LOW' | 'MEDIUM' | 'HIGH' | 'EMERGENCY';
  summary: string;
  // The patient's own words, and the clinic's reply once there is one.
  patientQuestion?: string | null;
  response?: string | null;
  respondedAt?: string | null;
  status: EscalationStatus;
  createdAt: string;
  updatedAt: string;
  resolvedAt: string | null;
}

const STATUS: Record<EscalationStatus, { label: string; tone: StampTone }> = {
  OPEN: { label: 'Open', tone: 'wait' },
  ACKNOWLEDGED: { label: 'Seen', tone: 'pen' },
  RESOLVED: { label: 'Resolved', tone: 'good' },
};

const URGENCY_ORDER: AdminEscalationItem['urgency'][] = ['EMERGENCY', 'HIGH', 'MEDIUM', 'LOW'];

function categoryLabel(code: string): string {
  const known = (CATEGORY_LABEL as Record<string, string>)[code];
  if (known) return known;
  const words = code.replace(/_/g, ' ').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function AdminEscalations() {
  const [statusFilter, setStatusFilter] = useState('');
  const [urgencyFilter, setUrgencyFilter] = useState('');
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<AdminEscalationItem[]>([]);
  const [pagination, setPagination] = useState<PaginationMeta>({
    page: 1,
    limit: 20,
    total: 0,
    totalPages: 1,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // The row being marked, so its buttons can show they are busy.
  const [changingId, setChangingId] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { data } = await api.get<{
        success: boolean;
        data: PaginatedResult<AdminEscalationItem>;
      }>('/admin/escalations', {
        params: {
          page,
          limit: 20,
          status: statusFilter || undefined,
          urgency: urgencyFilter || undefined,
        },
      });
      setItems(data.data.items);
      setPagination(data.data.pagination);
    } catch (err) {
      setError(getApiErrorMessage(err, 'We could not open the escalations.'));
    } finally {
      setLoading(false);
    }
  }, [page, statusFilter, urgencyFilter]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const updateStatus = async (id: string, status: EscalationStatus) => {
    setError(null);
    setChangingId(id);
    try {
      await api.patch(`/admin/escalations/${id}`, { status });
      await loadData();
    } catch (err) {
      setError(getApiErrorMessage(err, 'We could not update this escalation.'));
    } finally {
      setChangingId(null);
    }
  };

  const filtering = Boolean(statusFilter || urgencyFilter);
  const clearFilters = () => {
    setStatusFilter('');
    setUrgencyFilter('');
    setPage(1);
  };

  return (
    <div>
      <PageHeader
        eyebrow="Across every clinic"
        title="Escalations"
        lede="Every time CareLoop stopped and handed a patient to a person instead of answering itself."
      />

      <div className="mb-4 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="grid w-full grid-cols-2 gap-3 sm:flex sm:w-auto sm:items-end">
          <Field label="Status" className="sm:w-44">
            <Select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
            >
              <option value="">Any status</option>
              {(Object.keys(STATUS) as EscalationStatus[]).map((s) => (
                <option key={s} value={s}>
                  {STATUS[s].label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Urgency" className="sm:w-44">
            <Select
              value={urgencyFilter}
              onChange={(e) => {
                setUrgencyFilter(e.target.value);
                setPage(1);
              }}
            >
              <option value="">Any urgency</option>
              {URGENCY_ORDER.map((u) => (
                <option key={u} value={u}>
                  {URGENCY[u].label}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        {!loading && items.length > 0 && (
          <p className="pb-1 text-sm text-ink-3">
            <span className="num text-ink">{pagination.total}</span>{' '}
            {pagination.total === 1 ? 'escalation' : 'escalations'}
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
        <Spinner label="Opening the escalations" />
      ) : items.length === 0 ? (
        filtering ? (
          <EmptyState
            title="Nothing matches that"
            description="No escalation has this status and urgency. Try a wider search."
            action={<Button onClick={clearFilters}>Show all escalations</Button>}
          />
        ) : (
          <EmptyState
            title="No escalations yet"
            description="When CareLoop cannot or should not answer a patient itself, it hands the call to a person and writes it down here."
          />
        )
      ) : (
        <>
          <Sheet flush className={`transition-opacity ${loading ? 'opacity-60' : ''}`}>
            <div className="overflow-x-auto" aria-busy={loading}>
              <table className="ledger">
                <thead>
                  <tr>
                    <th>Raised</th>
                    <th>Patient</th>
                    <th>What it is about</th>
                    <th>Urgency</th>
                    <th>Status</th>
                    <th aria-label="Actions" />
                  </tr>
                </thead>
                <tbody>
                  {items.map((esc) => {
                    const urgency = URGENCY[esc.urgency] ?? { label: esc.urgency, tone: 'mute' as StampTone };
                    const status = STATUS[esc.status] ?? { label: esc.status, tone: 'mute' as StampTone };
                    const question = esc.patientQuestion?.trim();
                    const showSummary = esc.summary && esc.summary.trim() !== question;
                    const busy = changingId === esc._id;
                    return (
                      <tr key={esc._id}>
                        <td className="num whitespace-nowrap text-sm text-ink-2">
                          <p className="text-ink">{formatRelativeDay(esc.createdAt)}</p>
                          <p className="mt-0.5 text-ink-3">{formatClock(esc.createdAt)}</p>
                        </td>
                        <td className="min-w-[11rem]">
                          <p className="font-semibold text-ink">{esc.patientId?.userId?.name ?? 'Patient'}</p>
                          <p className="mt-0.5 text-sm text-ink-3">
                            {esc.clinicId?.name ?? 'No clinic chosen yet'}
                          </p>
                        </td>
                        <td className="min-w-[17rem] max-w-md">
                          <p className="label">{categoryLabel(esc.reasonCategory)}</p>
                          {question && <p className="bubble bubble-patient mt-1.5">{question}</p>}
                          {showSummary && (
                            <p className={`mt-1.5 ${question ? 'text-[0.95rem] text-ink-3' : 'text-ink-2'}`}>
                              {esc.summary}
                            </p>
                          )}
                          {esc.response && (
                            <div className="mt-2 flex flex-col items-end">
                              <p className="bubble bubble-doctor bubble-right">{esc.response}</p>
                              {esc.respondedAt && (
                                <p className="mt-1 text-sm text-ink-3">
                                  Answered {formatDayTime(esc.respondedAt)}
                                </p>
                              )}
                            </div>
                          )}
                        </td>
                        <td>
                          <Stamp tone={urgency.tone}>{urgency.label}</Stamp>
                        </td>
                        <td className="whitespace-nowrap">
                          <Stamp tone={status.tone}>{status.label}</Stamp>
                          {esc.acknowledgedByUserId?.name && (
                            <p className="mt-1 text-sm text-ink-3">by {esc.acknowledgedByUserId.name}</p>
                          )}
                          {esc.resolvedAt && (
                            <p className="num mt-0.5 text-xs text-ink-3">{formatDayTime(esc.resolvedAt)}</p>
                          )}
                        </td>
                        <td>
                          <div className="flex justify-end gap-1.5">
                            {esc.status === 'OPEN' && (
                              <Button
                                small
                                variant="quiet"
                                disabled={busy}
                                onClick={() => void updateStatus(esc._id, 'ACKNOWLEDGED')}
                              >
                                Mark as seen
                              </Button>
                            )}
                            {esc.status !== 'RESOLVED' && (
                              <Button
                                small
                                variant="line"
                                disabled={busy}
                                onClick={() => void updateStatus(esc._id, 'RESOLVED')}
                              >
                                Resolve
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <Pagination pagination={pagination} onPageChange={setPage} />
          </Sheet>
          <p className="mt-3 text-sm text-ink-3">
            Anything you mark here is written to the{' '}
            <Link to="/admin/audit-logs" className="link">
              audit log
            </Link>
            .
          </p>
        </>
      )}
    </div>
  );
}
