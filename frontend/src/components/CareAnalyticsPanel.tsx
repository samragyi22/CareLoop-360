import { useEffect, useState } from 'react';
import { getApiErrorMessage } from '../services/api';
import type { CareAnalytics } from '../services/care.service';
import { formatDuration, formatPercent } from '../utils/format';
import { CallsChart } from './CallsChart';
import { ErrorBanner } from './ErrorBanner';
import { Sheet, Spinner, Tally } from './ui';

const PERIODS = [7, 14, 30] as const;

// How the loop is closing: what CareLoop handled on its own, what it handed to people, and how
// quickly people answered. One period control scopes every number on the panel.
export function CareAnalyticsPanel({
  title,
  load,
}: {
  title: string;
  load: (days: number) => Promise<CareAnalytics>;
}) {
  const [days, setDays] = useState<(typeof PERIODS)[number]>(14);
  const [data, setData] = useState<CareAnalytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    load(days)
      .then((result) => {
        if (!active) return;
        setData(result);
        setError(null);
      })
      .catch((err) => active && setError(getApiErrorMessage(err, 'Could not load the figures.')))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [days, load]);

  const handled = data
    ? data.handledByCareLoop.appointmentsRequested +
      data.handledByCareLoop.appointmentsMoved +
      data.handledByCareLoop.appointmentsCancelled
    : 0;

  return (
    <Sheet
      title={title}
      action={
        <div className="flex items-center rounded-full bg-well p-1" role="group" aria-label="Period">
          {PERIODS.map((period) => (
            <button
              key={period}
              type="button"
              aria-pressed={days === period}
              onClick={() => setDays(period)}
              className={`rounded-full px-3.5 py-1.5 text-[0.95rem] font-semibold leading-tight transition-colors ${
                days === period ? 'bg-sheet text-ink shadow-sm' : 'text-ink-2 hover:text-ink'
              }`}
            >
              {period} days
            </button>
          ))}
        </div>
      }
    >
      {error && <ErrorBanner message={error} />}
      {!data ? (
        <Spinner label="Adding up" />
      ) : (
        // While a new period loads, the previous figures stay in place, dimmed.
        <div className={`transition-opacity ${loading ? 'opacity-50' : ''}`}>
          <div className="grid grid-cols-2 gap-x-6 gap-y-6 lg:grid-cols-5">
            <Tally
              label="Calls"
              value={data.calls.total}
              note={
                data.calls.averageDurationMs
                  ? `about ${formatDuration(data.calls.averageDurationMs)} each`
                  : 'none yet'
              }
            />
            <Tally
              label="Bookings handled by voice"
              value={handled}
              note={`${data.handledByCareLoop.healthUpdates} health updates taken`}
            />
            <Tally
              label="Clinic calls answered"
              value={formatPercent(data.clinicCalls.completionRate)}
              note={`${data.clinicCalls.delivered} delivered, ${data.clinicCalls.missed} missed`}
              tone={data.clinicCalls.missed > data.clinicCalls.delivered ? 'alert' : 'plain'}
            />
            <Tally
              label="Calls passed to staff"
              value={formatPercent(data.escalation.rate)}
              note={`${data.escalation.open} still open`}
            />
            <Tally
              label="Typical time to reply"
              value={data.escalation.medianResponseMs ? formatDuration(data.escalation.medianResponseMs) : '—'}
              note={
                data.reliability.savesChecked > 0
                  ? `${data.reliability.savesVerified} of ${data.reliability.savesChecked} saves verified`
                  : 'no saves to verify yet'
              }
            />
          </div>
          <div className="mt-7 border-t border-rule pt-5">
            <CallsChart series={data.series} />
          </div>
        </div>
      )}
    </Sheet>
  );
}
