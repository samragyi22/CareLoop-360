import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AppointmentSlip } from '../components/AppointmentSlip';
import { ErrorBanner } from '../components/ErrorBanner';
import { Notice, Sheet, Spinner, Stamp } from '../components/ui';
import { useAuth } from '../context/AuthContext';
import { getApiErrorMessage } from '../services/api';
import {
  declineClinicCall,
  fetchMyClinicCalls,
  type PatientCallHistoryItem,
  type RingingCall,
} from '../services/care.service';
import { fetchPatientOverview, type PatientDashboardData } from '../services/patient.service';
import { formatAgo, formatLongDay } from '../utils/format';
import { CallSheet } from '../voice/CallSheet';
import { IncomingCall } from '../voice/IncomingCall';
import { useVoiceCall } from '../voice/useVoiceCall';

const KIND_LABEL: Record<PatientCallHistoryItem['kind'], string> = {
  INSTRUCTION: 'Instruction',
  DOCTOR_REPLY: 'Doctor’s reply',
  FOLLOW_UP: 'Check-in',
  APPOINTMENT_REMINDER: 'Reminder',
};

export function PatientHome() {
  const { user } = useAuth();
  const firstName = user?.name.split(/\s+/)[0] ?? 'there';

  const [overview, setOverview] = useState<PatientDashboardData | null>(null);
  const [ringing, setRinging] = useState<RingingCall[]>([]);
  const [history, setHistory] = useState<PatientCallHistoryItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [snoozed, setSnoozed] = useState<string[]>([]);

  const load = useCallback(async () => {
    try {
      const [data, calls] = await Promise.all([fetchPatientOverview(), fetchMyClinicCalls()]);
      setOverview(data);
      setRinging(calls.ringing);
      setHistory(calls.history);
      setError(null);
    } catch (err) {
      setError(getApiErrorMessage(err, 'We could not load your page.'));
    }
  }, []);

  const call = useVoiceCall({ onWorkflowUpdate: load });

  useEffect(() => {
    void load();
  }, [load]);

  // A clinic call can start ringing at any time, so keep looking while no call is in progress.
  useEffect(() => {
    if (call.isActive) return;
    const timer = window.setInterval(() => void load(), 20_000);
    return () => window.clearInterval(timer);
  }, [call.isActive, load]);

  const waiting = ringing.filter((r) => !snoozed.includes(r._id));
  const incoming = !call.isActive && call.state !== 'ended' ? waiting[0] : undefined;

  const decline = async (id: string) => {
    setSnoozed((ids) => [...ids, id]);
    await declineClinicCall(id).catch(() => undefined);
  };

  const upcoming = overview?.upcomingAppointments ?? [];
  const recentFromClinic = history.filter((h) => h.status !== 'MISSED').slice(0, 3);

  return (
    <div className="space-y-8">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="label">{formatLongDay(new Date())}</p>
          <h1 className="display mt-1.5 text-[2.5rem] text-ink sm:text-[3rem]">Namaste, {firstName}.</h1>
        </div>
        {snoozed.length > 0 && waiting.length === 0 && ringing.length > 0 && (
          <button type="button" className="link" onClick={() => setSnoozed([])}>
            {ringing.length} clinic {ringing.length === 1 ? 'call is' : 'calls are'} still waiting
          </button>
        )}
      </header>

      {error && <ErrorBanner message={error} onRetry={() => void load()} />}

      {overview && overview.stats.grantedConsents === 0 && (
        <Notice tone="wait">
          Your clinic cannot call you with reminders or instructions yet.{' '}
          <Link to="/patient/profile" className="font-semibold underline underline-offset-2">
            Choose what it may call you about
          </Link>
          .
        </Notice>
      )}

      {incoming && (
        <IncomingCall
          call={incoming}
          more={waiting.length - 1}
          onAnswer={() => call.start(incoming._id)}
          onDecline={() => void decline(incoming._id)}
        />
      )}

      <CallSheet call={call} patientName={firstName} />

      <div className="grid gap-8 lg:grid-cols-[1.25fr_1fr]">
        <section>
          <div className="mb-3 flex items-baseline justify-between">
            <h2 className="title text-[1.35rem] text-ink">Your next visits</h2>
            <Link to="/patient/appointments" className="link text-sm">
              All appointments
            </Link>
          </div>
          {!overview ? (
            <Spinner label="Looking up your appointments" />
          ) : upcoming.length === 0 ? (
            <div className="rounded-[3px] border border-dashed border-rule-2 px-5 py-8">
              <p className="text-ink-2">You have nothing booked.</p>
              <p className="mt-1 text-ink-3">
                Call CareLoop above and say who you want to see, or{' '}
                <Link to="/patient/book" className="link">
                  pick a time yourself
                </Link>
                .
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {upcoming.slice(0, 3).map((appointment) => (
                <AppointmentSlip key={appointment._id} appointment={appointment} />
              ))}
            </div>
          )}
        </section>

        <Sheet
          title="From your clinic"
          action={
            <Link to="/patient/messages" className="link">
              See everything
            </Link>
          }
          flush
        >
          {recentFromClinic.length === 0 ? (
            <p className="px-5 py-6 text-ink-3">
              When your doctor sends an instruction or answers a question, CareLoop reads it to you on
              a call and keeps a copy here.
            </p>
          ) : (
            <ul className="divide-y divide-rule">
              {recentFromClinic.map((item) => (
                <li key={item._id} className="px-5 py-3.5">
                  <div className="flex items-center justify-between gap-3">
                    <span className="label">
                      {KIND_LABEL[item.kind]} · {item.doctorId?.name ?? item.clinicId?.name}
                    </span>
                    <span className="text-xs text-ink-3">{formatAgo(item.deliveredAt ?? item.scheduledFor)}</span>
                  </div>
                  {item.kind === 'FOLLOW_UP' ? (
                    <p className="mt-1 text-ink-2">You answered {item.questions.length} check-in questions.</p>
                  ) : (
                    <p className={item.kind === 'APPOINTMENT_REMINDER' ? 'mt-1 text-ink-2' : 'hand mt-1'}>
                      {item.message}
                    </p>
                  )}
                  {item.status === 'NEEDS_CLARIFICATION' && (
                    <Stamp tone="wait" className="mt-2">
                      Your question is with the clinic
                    </Stamp>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Sheet>
      </div>
    </div>
  );
}
