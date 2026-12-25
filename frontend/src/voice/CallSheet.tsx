import { Check, Hand, Mic, Square, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { SlipTime } from '../components/AppointmentSlip';
import { BrandMark } from '../components/BrandLogo';
import { Button, Notice, Stamp } from '../components/ui';
import { formatDuration, formatLongDay } from '../utils/format';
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
  ended: 'Conversation ended',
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
      <p className="text-ink-3">Each thing CareLoop looks up or saves for you is listed here as it happens.</p>
    );
  }
  return (
    <ol className="space-y-2.5">
      {steps.map((line) =>
        line.kind === 'agent' ? (
          <li key={line.id} className="pt-1.5 font-semibold text-brand first:pt-0">
            {line.agentLabel}
          </li>
        ) : (
          <li key={line.id} className="flex animate-rise gap-2.5 leading-snug">
            <span
              className={`mt-px flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-white ${
                line.ok ? 'bg-ok' : 'bg-signal'
              }`}
            >
              {line.ok ? <Check className="h-3 w-3" strokeWidth={3.8} /> : <X className="h-3 w-3" strokeWidth={3.8} />}
            </span>
            <span className={line.agent === 'VERIFICATION' ? 'font-semibold text-ok' : 'text-ink-2'}>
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
    <div className="mb-6 animate-rise">
      <p className="title mb-2.5 text-[1.4rem] text-ink">{heading}</p>
      <div className="slip !border-2 !border-brand">
        <SlipTime at={pending.when} timezone={pending.timezone} />
        <div className="min-w-0 flex-1 px-4 py-3.5">
          <p className="title text-[1.1rem] text-ink">{pending.service}</p>
          <p className="mt-0.5 text-ink-2">
            {pending.doctor} · {pending.clinic}
          </p>
          <p className="text-ink-2">{formatLongDay(pending.when, pending.timezone)}</p>
        </div>
      </div>
      <p className="mt-2.5 font-semibold text-ink">
        Say “yes” to go ahead, or “no” to leave it.
        <span className="ml-1.5 whitespace-nowrap font-normal text-ink-3">हाँ / नहीं</span>
      </p>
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
    <div className="flex max-h-[25rem] flex-col gap-2 overflow-y-auto pr-1">
      {call.captions.map((line, index) => {
        const own = line.role === 'careloop';
        const sameSpeaker = call.captions[index - 1]?.role === line.role;
        return (
          <div
            key={line.id}
            className={`flex max-w-[88%] flex-col ${own ? 'items-start self-start' : 'items-end self-end'}`}
          >
            {sameSpeaker ? (
              <span className="sr-only">{own ? 'CareLoop' : patientName}</span>
            ) : (
              <span className={`label mb-1 mt-2 px-1 ${own ? 'text-brand' : 'text-patient-deep'}`}>
                {own ? 'CareLoop' : patientName}
              </span>
            )}
            <p
              className={`bubble ${own ? 'bubble-careloop' : 'bubble-patient bubble-right'} ${
                line.id === latestCareLoop ? 'text-[1.12rem]' : ''
              } ${own || line.final ? '' : 'opacity-65'}`}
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
    <div className="p-6 sm:p-9">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="label">
            Conversation ended ·{' '}
            <span className="num">
              {call.startedAt && call.endedAt ? formatDuration(call.endedAt - call.startedAt) : '—'}
            </span>
          </p>
          <h2 className="display mt-2 text-[2.1rem] text-ink">
            {done.length > 0 ? 'Here is what was done' : 'Nothing was changed'}
          </h2>
        </div>
        {verified && (
          <Stamp tone="good" large className="animate-stamp">
            Checked in clinic records
          </Stamp>
        )}
      </div>
      {done.length > 0 && (
        <ul className="mt-5 space-y-2.5 text-[1.08rem]">
          {done.map((line) => (
            <li key={line.id} className="flex gap-3 text-ink">
              <Check className="mt-0.5 h-5 w-5 shrink-0 text-ok" strokeWidth={3} aria-hidden="true" />
              {line.label}
            </li>
          ))}
        </ul>
      )}
      {call.error && <p className="mt-4 text-signal-deep">{call.error}</p>}
      <div className="mt-7 flex flex-wrap gap-2">
        <Button variant="primary" icon={<Mic className="h-4 w-4" />} onClick={() => call.start()}>
          Talk again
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
      <section className="sheet sheet-raised !rounded-panel" aria-label="Conversation summary">
        <CallSummary call={call} />
      </section>
    );
  }

  if (!call.isActive) {
    return (
      <section
        className="on-brand relative overflow-hidden rounded-panel bg-brand text-white"
        aria-label="Voice agent"
      >
        <BrandMark
          className="pointer-events-none absolute -bottom-52 -right-36 h-[44rem] w-[44rem] text-white/[0.07]"
          dot="fill-transparent"
        />
        <div className="relative grid lg:grid-cols-[1.25fr_1fr]">
          <div className="p-6 sm:p-10">
            <p className="label text-white/80">Voice agent · English · हिन्दी · Hinglish</p>
            <h2 className="display mt-3 text-[2.6rem] sm:text-[3.7rem]">Just say what you need.</h2>
            <p className="display mt-4 text-[1.6rem] !leading-snug text-patient">बोलिए, हम सुन रहे हैं।</p>
            <p className="mt-4 max-w-md text-[1.05rem] text-white/90">
              No forms to fill in. Say how you are feeling, ask your doctor a question, or book a visit,
              and it goes straight to your clinic. The voice agent does not give medical advice.
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-x-5 gap-y-4">
              <button
                type="button"
                onClick={() => call.start()}
                disabled={!configured}
                className="group flex items-center gap-4 rounded-full bg-white py-2.5 pl-2.5 pr-8 text-ink transition-transform hover:scale-[1.02] active:scale-[0.98] disabled:scale-100 disabled:opacity-55"
              >
                <span className="relative flex h-16 w-16 items-center justify-center">
                  {configured && (
                    <span className="absolute inset-0 animate-ring rounded-full bg-patient" aria-hidden="true" />
                  )}
                  <span className="relative flex h-16 w-16 items-center justify-center rounded-full bg-patient text-ink">
                    <Mic className="h-7 w-7" strokeWidth={2.4} />
                  </span>
                </span>
                <span className="text-left">
                  <span className="title block text-[1.3rem] !leading-tight">Talk to CareLoop</span>
                  <span className="mt-0.5 block font-medium leading-tight text-ink-2">बात शुरू करें</span>
                </span>
              </button>
              <p className="max-w-[13rem] text-[0.95rem] leading-snug text-white/85">
                Uses your microphone. You can stop any time.
              </p>
            </div>

            <div className="mt-6 space-y-2.5 empty:hidden">
              {call.statusError && <Notice tone="alert">{call.statusError}</Notice>}
              {call.providerStatus && !configured && (
                <Notice tone="wait">
                  The voice agent is switched off on this server: {call.providerStatus.missingProviders.join(', ')}{' '}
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

          <div className="flex flex-col justify-center p-6 pt-0 sm:p-10 sm:pt-0 lg:pl-0 lg:pt-10">
            <p className="label text-right text-white/80">You can say</p>
            <ul className="mt-4 flex flex-col items-end gap-4">
              {THINGS_TO_SAY.map((line) => (
                <li key={line.text} className="text-right">
                  <p className="bubble bubble-patient bubble-right ml-auto text-left text-[1.08rem]">{line.text}</p>
                  <p className="mt-1 px-1 text-[0.9rem] text-white/80">{line.tag}</p>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="sheet sheet-raised overflow-hidden !rounded-panel" aria-label="Talking to the voice agent">
      <div className="on-brand bg-brand pb-4 pt-6 text-white">
        <div className="flex flex-wrap items-start justify-between gap-4 px-5 sm:px-8">
          <div>
            <p className="label flex items-center gap-2.5 text-white/85">
              <span className="h-2.5 w-2.5 rounded-full bg-patient [animation:blink_1.4s_ease-in-out_infinite]" />
              Voice agent
              <span className="num text-white">{elapsed}</span>
            </p>
            <p className="display mt-2 text-[2rem] sm:text-[2.4rem]" aria-live="polite">
              {STATE_LINE[call.state]}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {(call.state === 'speaking' || call.state === 'processing') && (
              <Button variant="line" icon={<Hand className="h-4 w-4" />} onClick={call.interrupt}>
                Interrupt
              </Button>
            )}
            <Button variant="danger" icon={<Square className="h-4 w-4 fill-current" />} onClick={call.end}>
              End
            </Button>
          </div>
        </div>
        <div className="mt-3">
          <VoiceTrace
            micLevelRef={call.micLevelRef}
            outLevelRef={call.outLevelRef}
            speaking={call.state === 'speaking'}
            live={call.state !== 'connecting' && call.state !== 'reconnecting'}
          />
        </div>
      </div>

      {(call.noSignal || call.error) && (
        <div className="space-y-2 px-5 pt-5 sm:px-8">
          {call.noSignal && call.state === 'listening' && (
            <Notice tone="wait">
              No sound is reaching CareLoop. Check that the right microphone is selected and not muted.
            </Notice>
          )}
          {call.error && <Notice tone="alert">{call.error}</Notice>}
        </div>
      )}

      <div className="grid lg:grid-cols-[1.45fr_1fr]">
        <div className="px-5 py-6 sm:px-8">
          <h2 className="title text-[1.2rem] text-ink">Conversation</h2>
          <div className="mt-1">
            <Transcript call={call} patientName={patientName} />
          </div>
        </div>
        <aside className="border-t border-rule bg-paper px-5 py-6 sm:px-8 lg:border-l lg:border-t-0">
          <ConfirmationSlip call={call} />
          <h2 className="title mb-3.5 text-[1.2rem] text-ink">What CareLoop is doing</h2>
          <Worksheet lines={call.worksheet} />
        </aside>
      </div>
    </section>
  );
}
