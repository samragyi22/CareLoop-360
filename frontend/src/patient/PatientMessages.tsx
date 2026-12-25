import { useEffect, useState } from 'react';
import { EmptyState } from '../components/EmptyState';
import { ErrorBanner } from '../components/ErrorBanner';
import { PageHeader, Spinner, Stamp, Tabs } from '../components/ui';
import { getApiErrorMessage } from '../services/api';
import {
  fetchMyCareRecord,
  fetchMyClinicCalls,
  type PatientCallHistoryItem,
  type PatientCareRecord,
} from '../services/care.service';
import { formatDayTime, formatDuration } from '../utils/format';

type View = 'clinic' | 'questions' | 'updates' | 'calls';

const KIND_LABEL: Record<PatientCallHistoryItem['kind'], string> = {
  INSTRUCTION: 'Instruction',
  DOCTOR_REPLY: 'Reply to your question',
  FOLLOW_UP: 'Check-in call',
  APPOINTMENT_REMINDER: 'Appointment reminder',
};

function Entry({ when, label, children }: { when: string; label: string; children: React.ReactNode }) {
  return (
    <li className="grid gap-x-8 gap-y-2 border-b border-rule px-5 py-5 last:border-b-0 sm:grid-cols-[12rem_1fr]">
      <div>
        <p className="num font-semibold text-ink">{formatDayTime(when)}</p>
        <p className="label mt-0.5">{label}</p>
      </div>
      <div className="min-w-0">{children}</div>
    </li>
  );
}

export function PatientMessages() {
  const [view, setView] = useState<View>('clinic');
  const [history, setHistory] = useState<PatientCallHistoryItem[] | null>(null);
  const [record, setRecord] = useState<PatientCareRecord | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = () => {
    setError(null);
    Promise.all([fetchMyClinicCalls(), fetchMyCareRecord()])
      .then(([calls, care]) => {
        setHistory(calls.history);
        setRecord(care);
      })
      .catch((err) => setError(getApiErrorMessage(err, 'We could not load your records.')));
  };
  useEffect(load, []);

  const waitingAnswers = record?.questions.filter((q) => q.status !== 'RESOLVED').length ?? 0;

  return (
    <div>
      <PageHeader
        eyebrow="Your record with the clinic"
        title="From my clinic"
        lede="Everything CareLoop has passed between you and your clinic: what the doctor sent you, what you asked, and what you reported."
      />
      {error && <ErrorBanner message={error} onRetry={load} />}

      <Tabs
        value={view}
        onChange={setView}
        options={[
          { value: 'clinic', label: 'Sent by the clinic' },
          { value: 'questions', label: 'My questions', count: waitingAnswers },
          { value: 'updates', label: 'What I reported' },
          { value: 'calls', label: 'History' },
        ]}
      />

      {!history || !record ? (
        <Spinner label="Opening your record" />
      ) : (
        <div className="mt-5">
          {view === 'clinic' &&
            (history.length === 0 ? (
              <div>
                <EmptyState
                  title="Nothing from the clinic yet"
                  description="Instructions, reminders and answers from your doctor are read to you over the phone first, then kept here."
                />
              </div>
            ) : (
              <ul className="sheet">
                {history.map((item) => (
                  <Entry
                    key={item._id}
                    when={item.deliveredAt ?? item.scheduledFor}
                    label={`${KIND_LABEL[item.kind]}${item.doctorId ? ` · ${item.doctorId.name}` : ''}`}
                  >
                    {item.status === 'MISSED' ? (
                      <p className="text-ink-3">
                        CareLoop phoned but could not reach you. {item.clinicId?.name ?? 'The clinic'} has
                        been told.
                      </p>
                    ) : item.kind === 'FOLLOW_UP' ? (
                      <ul className="space-y-1 text-ink-2">
                        {item.questions.map((q) => (
                          <li key={q}>{q}</li>
                        ))}
                      </ul>
                    ) : (
                      <p
                        className={`bubble ${
                          item.kind === 'APPOINTMENT_REMINDER' ? 'bubble-careloop' : 'bubble-doctor'
                        }`}
                      >
                        {item.message}
                      </p>
                    )}
                    <div className="mt-2">
                      {item.status === 'NEEDS_CLARIFICATION' ? (
                        <Stamp tone="wait">You asked about this · with the clinic</Stamp>
                      ) : item.status === 'MISSED' ? (
                        <Stamp tone="alert">Missed</Stamp>
                      ) : (
                        <Stamp tone="good">{item.kind === 'FOLLOW_UP' ? 'Answered' : 'Heard and understood'}</Stamp>
                      )}
                    </div>
                  </Entry>
                ))}
              </ul>
            ))}

          {view === 'questions' &&
            (record.questions.length === 0 ? (
              <div>
                <EmptyState
                  title="You have not asked anything yet"
                  description="Tell the voice agent any medical question. It will not answer itself: it passes the question to your doctor, and your clinic phones you with the reply."
                />
              </div>
            ) : (
              <ul className="sheet">
                {record.questions.map((q) => (
                  <Entry key={q._id} when={q.createdAt} label={q.clinicId?.name ?? 'Clinic'}>
                    <p className="bubble bubble-patient">{q.patientQuestion || q.summary}</p>
                    {q.response ? (
                      <div className="mt-2">
                        <p className="bubble bubble-doctor">{q.response}</p>
                        {q.respondedAt && (
                          <p className="mt-1 text-sm text-ink-3">Answered {formatDayTime(q.respondedAt)}</p>
                        )}
                      </div>
                    ) : (
                      <p className="mt-2">
                        <Stamp tone="wait">Waiting for the clinic</Stamp>
                      </p>
                    )}
                  </Entry>
                ))}
              </ul>
            ))}

          {view === 'updates' &&
            (record.healthUpdates.length === 0 ? (
              <div>
                <EmptyState
                  title="No updates yet"
                  description="Tell CareLoop how you are feeling and it will write it down for your doctor, in your own words."
                />
              </div>
            ) : (
              <ul className="sheet">
                {record.healthUpdates.map((u) => (
                  <Entry
                    key={u._id}
                    when={u.createdAt}
                    label={u.source === 'FOLLOW_UP_CALL' ? 'Check-in answers' : 'You told CareLoop'}
                  >
                    {u.answers.length > 0 ? (
                      <dl className="space-y-2">
                        {u.answers.map((a, i) => (
                          <div key={i}>
                            <dt className="text-sm text-ink-3">{a.question}</dt>
                            <dd className="text-ink">{a.answer}</dd>
                          </div>
                        ))}
                      </dl>
                    ) : (
                      <p className="bubble bubble-patient">{u.summary}</p>
                    )}
                    {u.symptoms.length > 0 && (
                      <p className="mt-1.5 text-sm text-ink-3">
                        Noted: {u.symptoms.map((s) => s.name).join(' · ')}
                      </p>
                    )}
                  </Entry>
                ))}
              </ul>
            ))}

          {view === 'calls' &&
            (record.calls.length === 0 ? (
              <div>
                <EmptyState title="Nothing yet" description="Each time you use the voice agent, or your clinic phones you, it is listed here with what was done." />
              </div>
            ) : (
              <ul className="sheet">
                {record.calls.map((c) => (
                  <Entry
                    key={c._id}
                    when={c.startedAt}
                    label={`${c.direction === 'OUTBOUND' ? 'Phone call from your clinic' : 'You used the voice agent'} · ${formatDuration(c.durationMs)}`}
                  >
                    <p className="text-ink-2">{c.summary}</p>
                  </Entry>
                ))}
              </ul>
            ))}
        </div>
      )}
    </div>
  );
}
