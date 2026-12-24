import { Check, Hand, Phone, PhoneOff, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button, Notice, Stamp } from '../components/ui';
import { formatClock, formatDuration, formatLongDay } from '../utils/format';
import type { CallState, VoiceCall, WorksheetLine } from './useVoiceCall';
import { VoiceTrace } from './VoiceTrace';

const STATE_LINE: Record<CallState, string> = {
  idle: '',
  connecting: 'Connecting…',
  listening: 'Listening',
  processing: 'Working on it',
  speaking: 'CareLoop is speaking',
  reconnecting: 'Reconnecting…',
  error: 'Something went wrong',
  ended: 'Call ended',
};

const THINGS_TO_SAY = [
  { text: 'Mujhe kal shaam Dr. Mehta se milna hai.', tag: 'Hinglish' },
  { text: 'When is my next appointment?', tag: 'English' },
  { text: 'मुझे दो दिन से खाँसी है, डॉक्टर को बता दीजिए।', tag: 'हिन्दी' },
  { text: 'Kya main dawai khali pet le sakti hoon?', tag: 'A question for the doctor' },
];

function useElapsed(startedAt: number | null, endedAt: number | null): string {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!startedAt || endedAt) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [startedAt, endedAt]);
  if (!startedAt) return '00:00';
  const seconds = Math.max(0, Math.floor(((endedAt ?? now) - startedAt) / 1000));
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}

function Worksheet({ lines }: { lines: WorksheetLine[] }) {
  const steps = lines.filter((line) => line.kind !== 'outcome');
  if (steps.length === 0) {
    return (
      <p className="text-sm text-ink-3">
        Each thing CareLoop looks up or saves for you is listed here as it happens.
      </p>
    );
  }
  return (
    <ol className="space-y-2.5">
      {steps.map((line) =>
        line.kind === 'agent' ? (
          <li key={line.id} className="label pt-1 !text-leaf">
            {line.agentLabel}
          </li>
        ) : (
          <li key={line.id} className="flex animate-rise gap-2.5 text-[0.93rem] leading-snug">
            <span
              className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full ${
                line.ok ? 'bg-leaf text-sheet' : 'bg-signal text-sheet'
              }`}
            >
              {line.ok ? <Check className="h-2.5 w-2.5" strokeWidth={3.5} /> : <X className="h-2.5 w-2.5" strokeWidth={3.5} />}
            </span>
            <span className={line.agent === 'VERIFICATION' ? 'font-semibold text-leaf-deep' : 'text-ink-2'}>
              {line.label}
            </span>
          </li>
        )
      )}
    </ol>
  );
}

function ConfirmationSlip({ call }: { call: VoiceCall }) {
  const pending = call.confirmation;
  if (!pending) return null;
  const heading =
    pending.action === 'BOOK'
      ? 'Book this?'
      : pending.action === 'RESCHEDULE'
        ? 'Move to this time?'
        : 'Cancel this?';
  return (
    <div className="slip animate-rise mb-5 flex" style={{ ['--tear' as string]: '5.4rem' }}>
      <div className="flex w-[5.4rem] shrink-0 flex-col items-center justify-center px-2 py-4 text-center">
        <span className="num text-[1.25rem] font-medium leading-none text-ink">
          {formatClock(pending.when, pending.timezone)}
        </span>
        <span className="label mt-1.5">{formatLongDay(pending.when, pending.timezone).split(',')[0]}</span>
      </div>
      <div className="slip-tear min-w-0 flex-1 px-4 py-3.5">
        <p className="label !text-signal-deep">{heading}</p>
        <p className="title mt-1 text-[1.05rem] text-ink">{pending.service}</p>
        <p className="text-sm text-ink-2">
          {pending.doctor} · {pending.clinic}
        </p>
        <p className="text-sm text-ink-2">{formatLongDay(pending.when, pending.timezone)}</p>
        <p className="mt-2 border-t border-dashed border-rule-2 pt-2 text-sm font-semibold text-ink">
          Say “yes” to go ahead, or “no” to leave it.
          <span className="ml-1.5 font-normal text-ink-3">हाँ / नहीं</span>
        </p>
      </div>
    </div>
  );
}

function Transcript({ call, patientName }: { call: VoiceCall; patientName: string }) {
  const endRef = useRef<HTMLDivElement | null>(null);
  const lastId = call.captions[call.captions.length - 1]?.id;
  const lastText = call.captions[call.captions.length - 1]?.text;
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [lastId, lastText]);

  if (call.captions.length === 0) {
    return <p className="py-6 text-ink-3">The conversation will be written out here as you talk.</p>;
  }
  const latestCareLoop = [...call.captions].reverse().find((line) => line.role === 'careloop')?.id;
  return (
    <div className="max-h-[22rem] overflow-y-auto pr-2">
      {call.captions.map((line) => {
        const own = line.role === 'careloop';
        return (
          <div
            key={line.id}
            className="grid grid-cols-[4.6rem_1fr] gap-x-4 border-b border-rule/70 py-2.5 last:border-b-0 sm:grid-cols-[5.6rem_1fr]"
          >
            <span className={`label pt-[0.3rem] ${own ? '!text-leaf' : ''}`}>
              {own ? 'CareLoop' : patientName}
            </span>
            <p
              className={
                own
                  ? line.id === latestCareLoop
                    ? 'text-[1.08rem] leading-snug text-ink'
                    : 'text-ink-2'
                  : `text-ink-2 ${line.final ? '' : 'italic text-ink-3'}`
              }
            >
              {line.text}
            </p>
          </div>
        );
      })}
      <div ref={endRef} />
    </div>
  );
}

function CallSummary({ call }: { call: VoiceCall }) {
  const done = call.worksheet.filter((line) => line.kind === 'outcome');
  const verified = call.worksheet.some((line) => line.agent === 'VERIFICATION' && line.ok);
  return (
    <div className="p-6 sm:p-7">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="label">
            Call ended ·{' '}
            <span className="num">
              {call.startedAt && call.endedAt ? formatDuration(call.endedAt - call.startedAt) : '—'}
            </span>
          </p>
          <h2 className="title mt-1.5 text-[1.5rem] text-ink">
            {done.length > 0 ? 'Here is what was done on this call' : 'Nothing was changed on this call'}
          </h2>
        </div>
        {verified && (
          <Stamp tone="good" large tilt className="animate-stamp">
            Checked in clinic records
          </Stamp>
        )}
      </div>
      {done.length > 0 && (
        <ul className="mt-4 space-y-2">
          {done.map((line) => (
            <li key={line.id} className="flex gap-2.5 text-ink-2">
              <Check className="mt-1 h-4 w-4 shrink-0 text-leaf" strokeWidth={2.6} />
              {line.label}
            </li>
          ))}
        </ul>
      )}
      {call.error && <p className="mt-4 text-sm text-signal-deep">{call.error}</p>}
      <div className="mt-6 flex flex-wrap gap-2">
        <Button variant="primary" icon={<Phone className="h-4 w-4" />} onClick={() => call.start()}>
          Call again
        </Button>
        <Button variant="quiet" onClick={call.reset}>
          Close
        </Button>
      </div>
    </div>
  );
}

export function CallSheet({ call, patientName }: { call: VoiceCall; patientName: string }) {
  const elapsed = useElapsed(call.startedAt, call.endedAt);
  const configured = call.providerStatus?.configured ?? false;
  const budget = call.providerStatus?.llmBudget;
  const known = budget?.filter((b) => b.remainingRequests !== null) ?? [];
  const requestsLeft = known.length ? known.reduce((sum, b) => sum + (b.remainingRequests ?? 0), 0) : null;

  if (call.state === 'ended') {
    return (
      <section className="sheet sheet-stack" aria-label="Call summary">
        <CallSummary call={call} />
      </section>
    );
  }

  if (!call.isActive) {
    return (
      <section className="sheet sheet-stack overflow-hidden" aria-label="Call CareLoop">
        <div className="grid lg:grid-cols-[1.2fr_1fr]">
          <div className="p-6 sm:p-8">
            <p className="label">Voice line · English · हिन्दी · Hinglish</p>
            <h2 className="display mt-3 text-[2.3rem] text-ink sm:text-[2.9rem]">
              Just say what you need.
            </h2>
            <p className="mt-2 font-display text-[1.35rem] text-leaf">बोलिए, हम सुन रहे हैं।</p>
            <p className="mt-4 max-w-md text-ink-2">
              CareLoop books and moves appointments, notes how you are feeling for your doctor, and
              passes your questions to the clinic. It does not give medical advice.
            </p>

            <div className="mt-7 flex flex-wrap items-center gap-4">
              <button
                type="button"
                onClick={() => call.start()}
                disabled={!configured}
                className="group flex items-center gap-3.5 rounded-full bg-leaf py-2 pl-2 pr-6 text-sheet transition-colors hover:bg-leaf-deep disabled:bg-ink-3"
              >
                <span className="flex h-12 w-12 items-center justify-center rounded-full bg-sheet text-leaf transition-transform group-hover:scale-105 group-active:scale-95">
                  <Phone className="h-5 w-5" strokeWidth={2.2} />
                </span>
                <span className="text-left leading-tight">
                  <span className="block text-[1.08rem] font-semibold">Call CareLoop</span>
                  <span className="block text-sm opacity-80">कॉल शुरू करें</span>
                </span>
              </button>
              <p className="text-sm text-ink-3">Uses your microphone. You can hang up any time.</p>
            </div>

            <div className="mt-5 space-y-2.5">
              {call.statusError && <Notice tone="alert">{call.statusError}</Notice>}
              {call.providerStatus && !configured && (
                <Notice tone="wait">
                  Calls are switched off on this server: {call.providerStatus.missingProviders.join(', ')}{' '}
                  {call.providerStatus.missingProviders.length > 1 ? 'are' : 'is'} missing from the
                  backend settings.
                </Notice>
              )}
              {call.error && <Notice tone="alert">{call.error}</Notice>}
              {configured && requestsLeft !== null && requestsLeft <= 12 && (
                <Notice tone="wait">
                  The language service this server uses is close to its daily limit ({requestsLeft}{' '}
                  requests left). Simple requests still work; complex ones may have to wait.
                </Notice>
              )}
            </div>
          </div>

          <div className="border-t border-rule bg-well/45 p-6 sm:p-8 lg:border-l lg:border-t-0">
            <p className="label">You can say</p>
            <ul className="mt-3 divide-y divide-rule">
              {THINGS_TO_SAY.map((line) => (
                <li key={line.text} className="py-3">
                  <p className="font-display text-[1.08rem] leading-snug text-ink">“{line.text}”</p>
                  <p className="label mt-1">{line.tag}</p>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="sheet sheet-stack overflow-hidden" aria-label="Call in progress">
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 sm:px-6">
        <div className="flex items-center gap-4">
          <span className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-full bg-signal [animation:blink_1.4s_ease-in-out_infinite]" />
            <span className="label !text-signal-deep">
              {call.direction === 'outbound' ? 'Clinic call' : 'On call'}
            </span>
          </span>
          <span className="num text-[1.05rem] text-ink">{elapsed}</span>
          <span className="title text-[1.15rem] text-ink" aria-live="polite">
            {STATE_LINE[call.state]}
          </span>
        </div>
        <div className="flex items-center gap-2">
          {(call.state === 'speaking' || call.state === 'processing') && (
            <Button small variant="line" icon={<Hand className="h-4 w-4" />} onClick={call.interrupt}>
              Interrupt
            </Button>
          )}
          <Button small variant="danger" icon={<PhoneOff className="h-4 w-4" />} onClick={call.end}>
            End call
          </Button>
        </div>
      </div>

      <div className="border-y border-rule bg-sheet">
        <VoiceTrace
          micLevelRef={call.micLevelRef}
          outLevelRef={call.outLevelRef}
          speaking={call.state === 'speaking'}
          live={call.state !== 'connecting' && call.state !== 'reconnecting'}
        />
      </div>

      {(call.noSignal || call.error) && (
        <div className="space-y-2 px-5 pt-4 sm:px-6">
          {call.noSignal && call.state === 'listening' && (
            <Notice tone="wait">
              No sound is reaching CareLoop. Check that the right microphone is selected and not muted.
            </Notice>
          )}
          {call.error && <Notice tone="alert">{call.error}</Notice>}
        </div>
      )}

      <div className="grid lg:grid-cols-[1.55fr_1fr]">
        <div className="px-5 py-4 sm:px-6">
          <p className="label mb-1">Conversation</p>
          <Transcript call={call} patientName={patientName} />
        </div>
        <aside className="border-t border-rule bg-well/40 px-5 py-4 sm:px-6 lg:border-l lg:border-t-0">
          <ConfirmationSlip call={call} />
          <p className="label mb-3">What CareLoop is doing</p>
          <Worksheet lines={call.worksheet} />
        </aside>
      </div>
    </section>
  );
}
