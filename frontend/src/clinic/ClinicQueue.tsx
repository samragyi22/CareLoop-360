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
import { ringNoteForClinic, type RingNote } from '../utils/phoneRing';
import { CATEGORY_LABEL, URGENCY } from './queueLabels';

type View = 'open' | 'answered';

// One patient waiting. The question stays short so the queue can be read down at a glance; the
// reply form is open on the first card and one press away on the rest.
function QueueCard({
  item,
  doctors,
  first,
  onChanged,
}: {
  item: QueueItem;
  doctors: DoctorRecord[];
  first: boolean;
  onChanged: (ring?: RingNote) => void;
}) {
  const [replying, setReplying] = useState(false);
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

  const run = async (kind: 'reply' | 'close' | 'task', action: () => Promise<RingNote | void>) => {
    setBusy(kind);
    setError(null);
    try {
      const ring = await action();
      if (kind === 'task') setTaskAdded(true);
      else onChanged(ring ?? undefined);
    } catch (err) {
      setError(getApiErrorMessage(err, 'That did not go through.'));
    } finally {
      setBusy(null);
    }
  };

  const open = !resolved && (first || replying);
  const closeByPhone = () =>
    void run('close', async () => void (await setQueueStatus(item._id, 'RESOLVED')));

  return (
    <article
      className={`sheet grid gap-x-10 gap-y-4 p-5 ${open ? 'lg:grid-cols-[1fr_24rem]' : 'lg:grid-cols-[1fr_auto]'} ${
        urgent && !resolved ? '!border-2 !border-signal' : ''
      }`}
    >
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {patient ? (
            <Link to={`/clinic/patients/${patient._id}`} className="title text-[1.25rem] text-ink hover:text-brand hover:underline">
              {name}
            </Link>
          ) : (
            <span className="title text-[1.25rem] text-ink">{name}</span>
          )}
          {patient?.userId.phone && <span className="num text-ink-2">{patient.userId.phone}</span>}
          {urgent && <Stamp tone={urgency.tone}>{urgency.label}</Stamp>}
        </div>
        <p className="label mt-0.5">
          {CATEGORY_LABEL[item.reasonCategory]} · {formatAgo(item.createdAt)}
        </p>
        <blockquote className="bubble bubble-patient mt-3 text-[1.1rem]">
          {item.patientQuestion || item.summary}
        </blockquote>
        {item.sourceOutreachId && (
          <p className="mt-2 text-[0.95rem] text-ink-3">Asked while CareLoop was reading out a message from the clinic.</p>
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
          <div className="mt-3 flex flex-col items-end">
            <p className="bubble bubble-doctor bubble-right text-[1.1rem]">{item.response}</p>
            <p className="mt-1.5 text-[0.95rem] text-ink-3">
              Replied {item.respondedAt ? formatDayTime(item.respondedAt) : ''}
              {item.responseOutreachId ? ' · sent to the patient by phone call' : ''}
            </p>
          </div>
        )}
        {resolved && !item.response && <p className="mt-3 text-ink-3">Closed without a written reply.</p>}
      </div>

      {!resolved && !open && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="primary" onClick={() => setReplying(true)}>
              Reply
            </Button>
            <Button variant="quiet" loading={busy === 'close'} disabled={busy !== null} onClick={closeByPhone}>
              Dealt with by phone
            </Button>
          </div>
          {error && <Notice tone="alert">{error}</Notice>}
        </div>
      )}

      {open && (
        // Once someone starts on a reply the form stays open, even if a newer urgent question
        // takes this card's place at the top.
        <div className="space-y-3" onFocus={() => setReplying(true)}>
          <label className="block">
            <span className="label mb-1.5 block text-ink-2">Your reply</span>
            <Textarea
              rows={3}
              maxLength={1000}
              value={reply}
              onChange={(e) => setReply(e.target.value)}
              placeholder="Write it as you would say it to the patient."
              className="doctor-words"
              autoFocus={replying}
            />
          </label>
          <Select value={doctorId} onChange={(e) => setDoctorId(e.target.value)} aria-label="Signed by">
            <option value="">From the clinic</option>
            {doctors.map((d) => (
              <option key={d._id} value={d._id}>
                From {d.name}
              </option>
            ))}
          </Select>
          <label className="flex items-start gap-2.5 text-ink-2">
            <input
              type="checkbox"
              checked={byCall}
              onChange={(e) => setByCall(e.target.checked)}
              className="mt-1 h-[1.1rem] w-[1.1rem] shrink-0 accent-brand"
            />
            Have the calling agent phone them and read this out, word for word
          </label>
          {error && <Notice tone="alert">{error}</Notice>}
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="primary"
              loading={busy === 'reply'}
              disabled={reply.trim().length < 2 || busy !== null}
              onClick={() =>
                void run('reply', async () => {
                  const { phone } = await respondToQueueItem(item._id, {
                    response: reply.trim(),
                    doctorId: doctorId || undefined,
                    deliverByCall: byCall,
                  });
                  if (phone) return ringNoteForClinic(phone, name);
                })
              }
            >
              Send reply
            </Button>
            <Button variant="quiet" loading={busy === 'close'} disabled={busy !== null} onClick={closeByPhone}>
              Dealt with by phone
            </Button>
          </div>
          {patient &&
            (taskAdded ? (
              <p className="font-medium text-ok">Added to the to-do list on Today.</p>
            ) : (
              <button
                type="button"
                className="link text-[0.95rem]"
                disabled={busy !== null}
                onClick={() =>
                  void run('task', async () => {
                    await createTask({
                      title: `Phone ${name}`,
                      note: (item.patientQuestion || item.summary).slice(0, 300),
                      patientId: patient._id,
                    });
                  })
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
  const [ring, setRing] = useState<RingNote | null>(null);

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
        lede="Questions and concerns patients raised with the voice agent that only a person can answer. CareLoop never answers these itself. Your reply is read to the patient exactly as you write it."
      />
      {error && <ErrorBanner message={error} onRetry={() => void load()} />}
      {ring && (
        <div className="mb-6" role="status">
          <Notice tone={ring.tone}>{ring.text}</Notice>
        </div>
      )}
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
        <div className="mt-5 space-y-4">
          {shown.map((item, index) => (
            <QueueCard
              key={item._id}
              item={item}
              doctors={doctors}
              first={index === 0}
              onChanged={(next) => {
                setRing(next ?? null);
                void load();
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
}
