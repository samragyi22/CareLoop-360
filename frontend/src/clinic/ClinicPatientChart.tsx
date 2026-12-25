import { ArrowLeft, Phone } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ErrorBanner } from '../components/ErrorBanner';
import { getAppointmentStatusLabel, getAppointmentStatusTone, StatusPill } from '../components/StatusPill';
import { Button, Sheet, Spinner, Stamp, Textarea } from '../components/ui';
import { getApiErrorMessage } from '../services/api';
import {
  addClinicNote,
  fetchPatientChart,
  markUpdateReviewed,
  setTaskStatus,
  type PatientChart,
  type TimelineEntry,
} from '../services/care.service';
import type { ConsentPurpose } from '../services/types';
import { formatClock, formatDay, formatDuration } from '../utils/format';
import { CallComposer } from './CallComposer';
import { CONSENT_SHORT, LANGUAGE_LABEL } from './ClinicPatients';
import { CALL_STATUS } from './queueLabels';

const TYPE_LABEL: Record<TimelineEntry['type'], string> = {
  HEALTH_UPDATE: 'Reported',
  CALL: 'Call',
  APPOINTMENT: 'Visit',
  CLINIC_CALL: 'From clinic',
  QUESTION: 'Asked',
};

// The dot beside an entry takes the colour of whoever it came from, so the line can be read down as
// a conversation. Anything urgent is red whoever said it.
function dotFor(entry: TimelineEntry): string {
  if (entry.tone === 'urgent') return 'bg-signal';
  switch (entry.type) {
    case 'HEALTH_UPDATE':
      return entry.data.source === 'CLINIC_NOTE' ? 'bg-doctor' : 'bg-patient';
    case 'QUESTION':
      return 'bg-patient';
    case 'CLINIC_CALL':
      return entry.data.kind === 'INSTRUCTION' || entry.data.kind === 'DOCTOR_REPLY' ? 'bg-doctor' : 'bg-brand';
    case 'CALL':
      return 'bg-brand';
    default:
      return 'bg-rule-2';
  }
}

const AGENT_NAMES: Record<string, string> = {
  APPOINTMENT: 'Appointment agent',
  INFORMATION: 'Information agent',
  INTAKE: 'Intake agent',
  FOLLOW_UP: 'Follow-up agent',
  HUMAN_ESCALATION: 'Escalation agent',
  VERIFICATION: 'Verification agent',
  GENERAL: 'Coordinator',
};

function EntryBody({ entry, onReviewed }: { entry: TimelineEntry; onReviewed: () => void }) {
  const [open, setOpen] = useState(false);
  const d = entry.data;

  if (entry.type === 'HEALTH_UPDATE') {
    const answers: Array<{ question: string; answer: string }> = d.answers ?? [];
    const symptoms: Array<{ name: string; severity: string; duration: string }> = d.symptoms ?? [];
    const isNote = d.source === 'CLINIC_NOTE';
    return (
      <>
        {answers.length > 0 ? (
          <dl className="space-y-1.5">
            {answers.map((a, i) => (
              <div key={i}>
                <dt className="text-sm text-ink-3">{a.question}</dt>
                <dd className="text-ink">{a.answer}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className={`bubble ${isNote ? 'bubble-doctor' : 'bubble-patient'}`}>{entry.detail}</p>
        )}
        {symptoms.length > 0 && (
          <ul className="mt-2 flex flex-wrap gap-1.5">
            {symptoms.map((s) => (
              <li key={s.name} className="rounded-full border border-rule-2 px-2.5 py-0.5 text-[0.925rem] text-ink-2">
                {s.name}
                {s.severity !== 'UNSPECIFIED' ? ` · ${s.severity.toLowerCase()}` : ''}
              </li>
            ))}
          </ul>
        )}
        <div className="mt-2 flex flex-wrap items-center gap-3">
          {d.flagged && <Stamp tone="alert">Urgent wording</Stamp>}
          {!isNote &&
            (d.reviewedAt ? (
              <span className="text-sm text-ink-3">Read by the clinic</span>
            ) : (
              <button
                type="button"
                className="link text-sm"
                onClick={async () => {
                  await markUpdateReviewed(String(d.healthUpdateId)).catch(() => undefined);
                  onReviewed();
                }}
              >
                Mark as read
              </button>
            ))}
        </div>
      </>
    );
  }

  if (entry.type === 'CALL') {
    const steps: Array<{ agent: string; label: string; ok: boolean }> = d.steps ?? [];
    const transcript: Array<{ role: string; text: string }> = d.transcript ?? [];
    return (
      <>
        <p className="text-ink-2">{entry.detail}</p>
        <p className="mt-1 text-sm text-ink-3">
          <span className="num">{formatDuration(d.durationMs)}</span> · {d.turnCount} turns ·{' '}
          {LANGUAGE_LABEL[d.language === 'hinglish' ? 'hi-en' : d.language] ?? d.language}
          {(steps.length > 0 || transcript.length > 0) && (
            <button type="button" className="link ml-3" onClick={() => setOpen((v) => !v)}>
              {open ? 'Hide detail' : 'What CareLoop did'}
            </button>
          )}
        </p>
        {open && (
          <div className="mt-3 space-y-4 rounded-control bg-well px-4 py-3.5">
            {steps.length > 0 && (
              <ol className="space-y-1.5">
                {steps.map((s, i) => (
                  <li key={i} className="flex gap-2">
                    <span className={`font-bold ${s.ok ? 'text-ok' : 'text-signal-deep'}`}>{s.ok ? '✓' : '✕'}</span>
                    <span className="text-ink-2">
                      <span className="text-ink-3">{AGENT_NAMES[s.agent] ?? s.agent}:</span> {s.label}
                    </span>
                  </li>
                ))}
              </ol>
            )}
            {transcript.length > 0 ? (
              <div className="space-y-1.5">
                {transcript.map((line, i) => (
                  <p key={i} className="grid grid-cols-[4.75rem_1fr] gap-3">
                    <span
                      className={`label pt-0.5 ${line.role === 'careloop' ? 'text-brand' : 'text-patient-deep'}`}
                    >
                      {line.role === 'careloop' ? 'CareLoop' : 'Patient'}
                    </span>
                    <span className="text-ink-2">{line.text}</span>
                  </p>
                ))}
              </div>
            ) : (
              <p className="text-sm text-ink-3">
                The patient has not agreed to transcripts being kept, so only this summary is stored.
              </p>
            )}
          </div>
        )}
      </>
    );
  }

  if (entry.type === 'APPOINTMENT') {
    return (
      <div className="flex flex-wrap items-center gap-3">
        <StatusPill label={getAppointmentStatusLabel(d.status)} tone={getAppointmentStatusTone(d.status)} />
        {entry.detail && <span className="text-ink-2">{entry.detail}</span>}
      </div>
    );
  }

  if (entry.type === 'CLINIC_CALL') {
    const status = CALL_STATUS[d.status as keyof typeof CALL_STATUS];
    return (
      <>
        {/* The doctor's colour is for words a clinician wrote, not for questions or automatic reminders. */}
        <p
          className={`bubble ${
            d.kind === 'INSTRUCTION' || d.kind === 'DOCTOR_REPLY' ? 'bubble-doctor' : 'bubble-careloop'
          }`}
        >
          {entry.detail}
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          {status && <Stamp tone={status.tone}>{status.label}</Stamp>}
          {d.doctor && <span className="text-sm text-ink-3">{d.doctor}</span>}
          {d.status === 'NEEDS_CLARIFICATION' && d.patientResponse && (
            <span className="text-sm text-ink-2">Asked: “{d.patientResponse}”</span>
          )}
        </div>
      </>
    );
  }

  return (
    <>
      <p className="bubble bubble-patient">{entry.detail}</p>
      {d.response ? (
        <p className="bubble bubble-doctor bubble-right ml-auto mt-2">{d.response}</p>
      ) : d.status !== 'RESOLVED' ? (
        <p className="mt-2">
          <Stamp tone={entry.tone === 'urgent' ? 'alert' : 'wait'}>Waiting for an answer</Stamp>
          <Link to="/clinic/queue" className="link ml-3 text-sm">
            Answer in the queue
          </Link>
        </p>
      ) : (
        <p className="mt-1 text-sm text-ink-3">Closed without a written reply.</p>
      )}
    </>
  );
}

export function ClinicPatientChart() {
  const { patientId = '' } = useParams();
  const [chart, setChart] = useState<PatientChart | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [composer, setComposer] = useState<'INSTRUCTION' | 'FOLLOW_UP' | null>(null);
  const [note, setNote] = useState('');
  const [savingNote, setSavingNote] = useState(false);

  const load = useCallback(async () => {
    try {
      setChart(await fetchPatientChart(patientId));
      setError(null);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Could not open this chart.'));
    }
  }, [patientId]);

  useEffect(() => {
    setChart(null);
    void load();
  }, [load]);

  const saveNote = async (event: FormEvent) => {
    event.preventDefault();
    if (note.trim().length < 2) return;
    setSavingNote(true);
    try {
      await addClinicNote(patientId, note.trim());
      setNote('');
      await load();
    } catch (err) {
      setError(getApiErrorMessage(err, 'The note was not saved.'));
    } finally {
      setSavingNote(false);
    }
  };

  if (error && !chart) {
    return (
      <div className="space-y-4">
        <Link to="/clinic/patients" className="link inline-flex items-center gap-1.5">
          <ArrowLeft className="h-4 w-4" /> All patients
        </Link>
        <ErrorBanner message={error} onRetry={() => void load()} />
      </div>
    );
  }
  if (!chart) return <Spinner label="Opening the chart" />;

  const { patient } = chart;
  const name = patient.userId.name;
  const grantedPurposes = new Set(
    chart.consents.filter((c) => c.status === 'GRANTED').map((c) => c.consentPurpose)
  );
  const purposes = Object.keys(CONSENT_SHORT) as ConsentPurpose[];

  return (
    <div>
      <Link to="/clinic/patients" className="link inline-flex items-center gap-1.5 text-sm">
        <ArrowLeft className="h-4 w-4" /> All patients
      </Link>

      <header className="mb-8 mt-5 flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <p className="label">Patient chart</p>
          <h1 className="display mt-2 text-[2.1rem] text-ink sm:text-[2.6rem]">{name}</h1>
          <p className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-ink-2">
            {patient.userId.phone && <span className="num">{patient.userId.phone}</span>}
            <span>Speaks {LANGUAGE_LABEL[patient.preferredLanguage] ?? patient.preferredLanguage}</span>
            <span>{patient.userId.email}</span>
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => setComposer('FOLLOW_UP')}>Check in on {name.split(' ')[0]}</Button>
          <Button variant="primary" icon={<Phone className="h-4 w-4" />} onClick={() => setComposer('INSTRUCTION')}>
            Send a message
          </Button>
        </div>
      </header>

      {error && (
        <div className="mb-5">
          <ErrorBanner message={error} />
        </div>
      )}

      <div className="grid gap-8 xl:grid-cols-[1.7fr_1fr]">
        <section className="min-w-0">
          <h2 className="title mb-4 text-[1.5rem] text-ink">Timeline</h2>
          <form onSubmit={saveNote} className="sheet mb-4 p-5">
            <label className="block">
              <span className="label mb-1.5 block text-ink-2">Add a note to the chart</span>
              <Textarea
                rows={2}
                maxLength={800}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Seen in clinic, advised rest; review in a week."
                className="doctor-words"
              />
            </label>
            <div className="mt-3 flex justify-end">
              <Button type="submit" small variant="ink" loading={savingNote} disabled={note.trim().length < 2}>
                Save note
              </Button>
            </div>
          </form>

          {chart.timeline.length === 0 ? (
            <p className="text-ink-3">Nothing on this patient’s timeline yet.</p>
          ) : (
            <ol>
              {chart.timeline.map((entry, index) => (
                <li
                  key={entry.id}
                  className="grid grid-cols-[4.6rem_1.25rem_1fr] gap-x-3 sm:grid-cols-[6.4rem_1.25rem_1fr] sm:gap-x-4"
                >
                  <div className="num pt-4 text-right leading-snug">
                    <p className="font-semibold text-ink">{formatDay(entry.at)}</p>
                    <p className="text-[0.925rem] text-ink-3">{formatClock(entry.at)}</p>
                  </div>
                  <div className="relative" aria-hidden="true">
                    <span
                      className={`absolute left-1/2 w-1 -translate-x-1/2 bg-rule ${index === 0 ? 'top-7' : 'top-0'} ${
                        index === chart.timeline.length - 1 ? 'h-7' : 'bottom-0'
                      }`}
                    />
                    <span
                      className={`absolute left-1/2 top-[1.15rem] h-5 w-5 -translate-x-1/2 rounded-full border-4 border-paper ${dotFor(entry)}`}
                    />
                  </div>
                  <div className="min-w-0 pb-5 pt-4">
                    <p className="flex flex-wrap items-baseline gap-x-2.5">
                      <span className="label">{TYPE_LABEL[entry.type]}</span>
                      <span className="font-semibold text-ink">{entry.title}</span>
                    </p>
                    <div className="mt-1.5">
                      <EntryBody entry={entry} onReviewed={() => void load()} />
                    </div>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </section>

        <aside className="min-w-0 space-y-6">
          <Sheet title="May be called about" note="Set by the patient. CareLoop will not place a call they have not agreed to." flush>
            <ul className="divide-y divide-rule">
              {purposes.map((purpose) => (
                <li key={purpose} className="flex items-center justify-between gap-3 px-5 py-2.5">
                  <span className="text-ink-2 first-letter:uppercase">{CONSENT_SHORT[purpose]}</span>
                  {grantedPurposes.has(purpose) ? <Stamp tone="good">Agreed</Stamp> : <Stamp tone="mute">Not agreed</Stamp>}
                </li>
              ))}
            </ul>
          </Sheet>

          <Sheet title="Caregivers" note="People the patient has authorised the clinic to keep informed" flush>
            {chart.caregivers.length === 0 ? (
              <p className="px-5 py-4 text-ink-3">None authorised.</p>
            ) : (
              <ul className="divide-y divide-rule">
                {chart.caregivers.map((c) => (
                  <li key={c._id} className="px-5 py-3">
                    <p className="font-semibold text-ink">
                      {c.name} <span className="font-normal text-ink-3">· {c.relationship}</span>
                    </p>
                    <p className="num text-sm text-ink-2">{c.phone}</p>
                    <p className="mt-1 text-sm text-ink-3">
                      {[c.canReceiveUpdates && 'May be told about updates', c.canManageAppointments && 'May arrange appointments']
                        .filter(Boolean)
                        .join(' · ') || 'Contact only'}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </Sheet>

          {chart.openTasks.length > 0 && (
            <Sheet title="To do for this patient" flush>
              <ul className="divide-y divide-rule">
                {chart.openTasks.map((task) => (
                  <li key={task._id} className="flex items-start gap-3 px-5 py-3">
                    <input
                      type="checkbox"
                      aria-label={`Mark “${task.title}” as done`}
                      className="mt-1 h-[1.1rem] w-[1.1rem] shrink-0 accent-brand"
                      onChange={async () => {
                        await setTaskStatus(task._id, 'DONE').catch(() => undefined);
                        void load();
                      }}
                    />
                    <div>
                      <p className="text-ink">{task.title}</p>
                      {task.note && <p className="text-sm text-ink-3">{task.note}</p>}
                    </div>
                  </li>
                ))}
              </ul>
            </Sheet>
          )}
        </aside>
      </div>

      <CallComposer
        open={composer !== null}
        initialKind={composer ?? 'INSTRUCTION'}
        patient={{ id: patient._id, name }}
        onClose={() => setComposer(null)}
        onPlaced={() => void load()}
      />
    </div>
  );
}
