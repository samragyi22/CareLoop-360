import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { EmptyState } from '../components/EmptyState';
import { ErrorBanner } from '../components/ErrorBanner';
import { Button, Notice, PageHeader, Select, Spinner, Stamp, Tabs, Textarea } from '../components/ui';
import { getApiErrorMessage } from '../services/api';
import {
  createTask,
  fetchClinicDoctorOptions,
  fetchQueue,
  respondToQueueItem,
  setQueueStatus,
  type QueueItem,
} from '../services/care.service';
import type { DoctorRecord } from '../services/types';
import { formatAgo, formatDayTime } from '../utils/format';
import { CATEGORY_LABEL, URGENCY } from './queueLabels';

type View = 'open' | 'answered';

function QueueCard({
  item,
  doctors,
  onChanged,
}: {
  item: QueueItem;
  doctors: DoctorRecord[];
  onChanged: () => void;
}) {
  const [reply, setReply] = useState('');
  const [doctorId, setDoctorId] = useState('');
  const [byCall, setByCall] = useState(true);
  const [busy, setBusy] = useState<'reply' | 'close' | 'task' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [taskAdded, setTaskAdded] = useState(false);

  const patient = item.patientId;
  const name = patient?.userId.name ?? 'Patient';
  const urgency = URGENCY[item.urgency];
  const urgent = urgency.rank <= 1;
  const resolved = item.status === 'RESOLVED';

  const run = async (kind: 'reply' | 'close' | 'task', action: () => Promise<unknown>) => {
    setBusy(kind);
    setError(null);
    try {
      await action();
      if (kind === 'task') setTaskAdded(true);
      else onChanged();
    } catch (err) {
      setError(getApiErrorMessage(err, 'That did not go through.'));
    } finally {
      setBusy(null);
    }
  };

  return (
    <article
      className={`sheet grid gap-x-8 gap-y-4 p-5 lg:grid-cols-[1fr_22rem] ${
        urgent && !resolved ? 'border-l-[3px] border-l-signal' : ''
      }`}
    >
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {urgent && <Stamp tone={urgency.tone}>{urgency.label}</Stamp>}
          <span className="label">{CATEGORY_LABEL[item.reasonCategory]}</span>
          <span className="text-sm text-ink-3">{formatAgo(item.createdAt)}</span>
        </div>
        <p className="mt-2">
          {patient ? (
            <Link to={`/clinic/patients/${patient._id}`} className="title text-[1.2rem] text-ink hover:text-leaf hover:underline">
              {name}
            </Link>
          ) : (
            <span className="title text-[1.2rem] text-ink">{name}</span>
          )}
          {patient?.userId.phone && <span className="num ml-3 text-sm text-ink-2">{patient.userId.phone}</span>}
        </p>
        <blockquote className="mt-2 border-l-2 border-rule-2 pl-4 font-display text-[1.18rem] leading-snug text-ink">
          “{item.patientQuestion || item.summary}”
        </blockquote>
        {item.sourceOutreachId && (
          <p className="mt-2 text-sm text-ink-3">Asked while CareLoop was reading out a message from the clinic.</p>
        )}
        {urgent && !resolved && (
          <div className="mt-3">
            <Notice tone="alert">
              {item.reasonCategory === 'EMERGENCY'
                ? 'CareLoop told the caller to ring emergency services straight away and did not try to assess them. Please phone the patient.'
                : 'CareLoop asked about warning signs and told the caller to seek emergency help if they have any. A clinician should phone the patient.'}
            </Notice>
          </div>
        )}
        {resolved && item.response && (
          <div className="mt-3 border-l-2 border-pen pl-4">
            <p className="hand">{item.response}</p>
            <p className="mt-0.5 text-sm text-ink-3">
              Replied {item.respondedAt ? formatDayTime(item.respondedAt) : ''}
              {item.responseOutreachId ? ' · CareLoop reads it to the patient on their next call' : ''}
            </p>
          </div>
        )}
        {resolved && !item.response && <p className="mt-3 text-sm text-ink-3">Closed without a written reply.</p>}
      </div>

      {!resolved && (
        <div className="space-y-3">
          <label className="block">
            <span className="label mb-1.5 block">Your reply</span>
            <Textarea
              rows={3}
              maxLength={1000}
              value={reply}
              onChange={(e) => setReply(e.target.value)}
              placeholder="Write it as you would say it to the patient."
              className="hand !text-[1.08rem]"
            />
          </label>
          <div className="flex items-center gap-3">
            <Select value={doctorId} onChange={(e) => setDoctorId(e.target.value)} aria-label="Signed by">
              <option value="">From the clinic</option>
              {doctors.map((d) => (
                <option key={d._id} value={d._id}>
                  From {d.name}
                </option>
              ))}
            </Select>
          </div>
          <label className="flex items-start gap-2 text-[0.95rem] text-ink-2">
            <input
              type="checkbox"
              checked={byCall}
              onChange={(e) => setByCall(e.target.checked)}
              className="mt-1 h-4 w-4 accent-leaf"
            />
            Have CareLoop call and read this out, word for word
          </label>
          {error && <Notice tone="alert">{error}</Notice>}
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="primary"
              loading={busy === 'reply'}
              disabled={reply.trim().length < 2 || busy !== null}
              onClick={() =>
                void run('reply', () =>
                  respondToQueueItem(item._id, {
                    response: reply.trim(),
                    doctorId: doctorId || undefined,
                    deliverByCall: byCall,
                  })
                )
              }
            >
              Send reply
            </Button>
            <Button
              variant="quiet"
              loading={busy === 'close'}
              disabled={busy !== null}
              onClick={() => void run('close', () => setQueueStatus(item._id, 'RESOLVED'))}
            >
              Dealt with by phone
            </Button>
          </div>
          {patient &&
            (taskAdded ? (
              <p className="text-sm text-leaf">Added to the to-do list on Today.</p>
            ) : (
              <button
                type="button"
                className="link text-sm"
                disabled={busy !== null}
                onClick={() =>
                  void run('task', () =>
                    createTask({
                      title: `Phone ${name}`,
                      note: (item.patientQuestion || item.summary).slice(0, 300),
                      patientId: patient._id,
                    })
                  )
                }
              >
                Add “phone {name.split(' ')[0]}” to the to-do list
              </button>
            ))}
        </div>
      )}
    </article>
  );
}

export function ClinicQueue() {
  const [view, setView] = useState<View>('open');
  const [items, setItems] = useState<QueueItem[] | null>(null);
  const [doctors, setDoctors] = useState<DoctorRecord[]>([]);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const result = await fetchQueue({ limit: 50 });
      setItems(result.items);
      setError(null);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Could not load the queue.'));
    }
  }, []);

  useEffect(() => {
    void load();
    fetchClinicDoctorOptions().then(setDoctors).catch(() => undefined);
    const timer = window.setInterval(() => void load(), 30_000);
    return () => window.clearInterval(timer);
  }, [load]);

  const open = useMemo(
    () =>
      (items ?? [])
        .filter((i) => i.status !== 'RESOLVED')
        .sort(
          (a, b) =>
            URGENCY[a.urgency].rank - URGENCY[b.urgency].rank ||
            new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
        ),
    [items]
  );
  const answered = useMemo(() => (items ?? []).filter((i) => i.status === 'RESOLVED'), [items]);
  const shown = view === 'open' ? open : answered;

  return (
    <div>
      <PageHeader
        eyebrow="Needs a clinician"
        title="Response queue"
        lede="Questions and concerns patients raised with CareLoop that only a person can answer. CareLoop never answers these itself. Your reply is read to the patient exactly as you write it."
      />
      {error && <ErrorBanner message={error} onRetry={() => void load()} />}
      <Tabs
        value={view}
        onChange={setView}
        options={[
          { value: 'open', label: 'Waiting for an answer', count: open.length },
          { value: 'answered', label: 'Answered' },
        ]}
      />
      {!items ? (
        <Spinner label="Opening the queue" />
      ) : shown.length === 0 ? (
        <div className="mt-6">
          <EmptyState
            title={view === 'open' ? 'Nobody is waiting' : 'Nothing answered yet'}
            description={
              view === 'open'
                ? 'When a patient asks CareLoop something medical, or asks for a person, it appears here.'
                : 'Replies you send are kept here with the question they answered.'
            }
          />
        </div>
      ) : (
        <div className="mt-6 space-y-5">
          {shown.map((item) => (
            <QueueCard key={item._id} item={item} doctors={doctors} onChanged={() => void load()} />
          ))}
        </div>
      )}
    </div>
  );
}
