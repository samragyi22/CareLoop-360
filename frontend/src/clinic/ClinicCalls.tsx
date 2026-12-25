import { Phone } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { EmptyState } from '../components/EmptyState';
import { ErrorBanner } from '../components/ErrorBanner';
import { Pagination } from '../components/Pagination';
import { Button, Notice, PageHeader, Sheet, Spinner, Stamp, Tabs } from '../components/ui';
import { getApiErrorMessage } from '../services/api';
import {
  cancelCall,
  fetchCareSummary,
  fetchClinicCalls,
  retryCall,
  ringNow,
  type OutreachRecord,
} from '../services/care.service';
import type { PaginationMeta } from '../services/types';
import { formatClock, formatRelativeDay } from '../utils/format';
import { ringNoteForClinic, type PhoneRing, type RingNote } from '../utils/phoneRing';
import { CallComposer } from './CallComposer';
import { CALL_KIND, CALL_STATUS } from './queueLabels';

type View = 'attention' | 'waiting' | 'done' | 'all';

const PHONE_TRY: Record<string, string> = {
  NO_ANSWER: 'Phone rang, no answer',
  BUSY: 'Phone was busy',
  FAILED: 'Phone call could not be placed',
  WRONG_PERSON: 'Someone else answered',
  DISCONNECTED: 'Call dropped part-way',
};

function Outcome({ call }: { call: OutreachRecord }) {
  const answers = call.healthUpdateId?.answers ?? [];
  if (call.kind === 'FOLLOW_UP' && answers.length > 0) {
    return (
      <dl className="mt-1.5 space-y-1.5 text-[0.93rem]">
        {answers.map((a, index) => (
          <div key={index}>
            <dt className="text-ink-3">{a.question}</dt>
            <dd className="text-ink">{a.answer}</dd>
          </div>
        ))}
      </dl>
    );
  }
  if (call.status === 'NEEDS_CLARIFICATION' && call.patientResponse) {
    return (
      <p className="mt-1.5 text-[0.93rem] text-ink">
        Asked: “{call.patientResponse}”{' '}
        <Link to="/clinic/queue" className="link whitespace-nowrap">
          Answer in the queue
        </Link>
      </p>
    );
  }
  if (call.status === 'MISSED') {
    const tries = call.attempts.length;
    return (
      <p className="mt-1.5 text-[0.93rem] text-ink-3">
        {tries === 0 ? 'Rang for three days with no answer.' : `Tried ${tries} ${tries === 1 ? 'time' : 'times'}; never completed.`}
      </p>
    );
  }
  if (call.patientResponse && call.status === 'ACKNOWLEDGED') {
    return <p className="mt-1.5 text-[0.93rem] text-ink-3">{call.patientResponse}</p>;
  }
  // Still waiting: say what happened when the patient's phone was rung.
  const lastTry = call.attempts[call.attempts.length - 1];
  const phoneNote = lastTry && PHONE_TRY[lastTry.outcome];
  if ((call.status === 'DUE' || call.status === 'SCHEDULED') && phoneNote) {
    return (
      <p className="mt-1.5 text-[0.93rem] text-ink-3">
        {phoneNote} at {formatClock(lastTry.at)}. Not delivered yet.
      </p>
    );
  }
  return null;
}

export function ClinicCalls() {
  const [view, setView] = useState<View>('attention');
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<OutreachRecord[] | null>(null);
  const [pagination, setPagination] = useState<PaginationMeta | null>(null);
  const [attentionCount, setAttentionCount] = useState(0);
  const [waitingCount, setWaitingCount] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [composer, setComposer] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [ring, setRing] = useState<RingNote | null>(null);

  const load = useCallback(async () => {
    try {
      const [result, summary] = await Promise.all([
        fetchClinicCalls({ view, page, limit: 20 }),
        fetchCareSummary(),
      ]);
      setItems(result.items);
      setPagination(result.pagination);
      setAttentionCount(summary.counts.missedCalls + summary.counts.needsClarification);
      setWaitingCount(summary.counts.waitingCalls);
      setError(null);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Could not load the calls.'));
    }
  }, [view, page]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 30_000);
    return () => window.clearInterval(timer);
  }, [load]);

  const act = async (call: OutreachRecord, action: (id: string) => Promise<PhoneRing | void>) => {
    setBusyId(call._id);
    setRing(null);
    try {
      const phone = await action(call._id);
      if (phone) setRing(ringNoteForClinic(phone, call.patientId?.userId.name ?? 'The patient'));
      await load();
    } catch (err) {
      setError(getApiErrorMessage(err, 'That did not go through.'));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div>
      <PageHeader
        eyebrow="Rings the patient’s phone for you"
        title="Calling agent"
        lede="Prescriptions, messages, check-ins and reminders, delivered to patients by phone call, with what each patient said back."
        actions={
          <Button variant="primary" icon={<Phone className="h-4 w-4" />} onClick={() => setComposer(true)}>
            Phone a patient
          </Button>
        }
      />
      {error && <ErrorBanner message={error} onRetry={() => void load()} />}
      {ring && (
        <div className="mb-6" role="status">
          <Notice tone={ring.tone}>{ring.text}</Notice>
        </div>
      )}
      <Tabs
        value={view}
        onChange={(next) => {
          setView(next);
          setPage(1);
          setItems(null);
        }}
        options={[
          { value: 'attention', label: 'Needs attention', count: attentionCount },
          { value: 'waiting', label: 'Ringing or scheduled', count: waitingCount },
          { value: 'done', label: 'Delivered' },
          { value: 'all', label: 'All' },
        ]}
      />

      {!items ? (
        <Spinner label="Looking up calls" />
      ) : items.length === 0 ? (
        <div className="mt-6">
          <EmptyState
            title={view === 'attention' ? 'Nothing needs you' : 'No calls here'}
            description={
              view === 'attention'
                ? 'Calls a patient never answered, or answered with a question, are listed here.'
                : 'Send a message or a check-in and it will appear here with what the patient said.'
            }
            action={
              <Button variant="line" onClick={() => setComposer(true)}>
                Phone a patient
              </Button>
            }
          />
        </div>
      ) : (
        <Sheet flush className="mt-6">
          <div className="overflow-x-auto">
            <table className="ledger">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Patient</th>
                  <th>What CareLoop says</th>
                  <th>What came back</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {items.map((call) => {
                  const status = CALL_STATUS[call.status];
                  const when = call.deliveredAt ?? call.scheduledFor;
                  return (
                    <tr key={call._id}>
                      <td className="num whitespace-nowrap">
                        <p className="text-[0.95rem] text-ink-3">{formatRelativeDay(when)}</p>
                        <p className="font-semibold text-ink">{formatClock(when)}</p>
                      </td>
                      <td className="min-w-[9rem]">
                        {call.patientId ? (
                          <Link
                            to={`/clinic/patients/${call.patientId._id}`}
                            className="font-semibold text-ink hover:text-brand hover:underline"
                          >
                            {call.patientId.userId.name}
                          </Link>
                        ) : (
                          'Patient'
                        )}
                        <p className="label mt-0.5">
                          {CALL_KIND[call.kind]}
                          {call.doctorId ? ` · ${call.doctorId.name}` : ''}
                        </p>
                      </td>
                      <td className="min-w-[16rem] max-w-[26rem]">
                        {call.kind === 'FOLLOW_UP' ? (
                          <ol className="list-decimal space-y-0.5 pl-4 text-ink-2">
                            {call.questions.map((q) => (
                              <li key={q}>{q}</li>
                            ))}
                          </ol>
                        ) : (
                          <p className={call.kind === 'APPOINTMENT_REMINDER' ? 'text-ink-2' : 'doctor-words'}>
                            {call.message}
                          </p>
                        )}
                      </td>
                      <td className="min-w-[14rem] max-w-[24rem]">
                        <Stamp tone={status.tone}>{status.label}</Stamp>
                        <Outcome call={call} />
                      </td>
                      <td className="whitespace-nowrap text-right">
                        {call.status === 'DUE' && (
                          <Button
                            small
                            variant="line"
                            loading={busyId === call._id}
                            onClick={() => void act(call, ringNow)}
                          >
                            Ring now
                          </Button>
                        )}
                        {(call.status === 'DUE' || call.status === 'SCHEDULED') && (
                          <Button
                            small
                            variant="quiet"
                            loading={busyId === call._id}
                            onClick={() => void act(call, cancelCall)}
                          >
                            Withdraw
                          </Button>
                        )}
                        {call.status === 'MISSED' && call.kind !== 'APPOINTMENT_REMINDER' && (
                          <Button
                            small
                            variant="line"
                            loading={busyId === call._id}
                            onClick={() => void act(call, retryCall)}
                          >
                            Call again
                          </Button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {pagination && <Pagination pagination={pagination} onPageChange={setPage} />}
        </Sheet>
      )}

      <CallComposer open={composer} onClose={() => setComposer(false)} onPlaced={() => void load()} />
    </div>
  );
}
