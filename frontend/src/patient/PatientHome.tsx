import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AppointmentSlip } from '../components/AppointmentSlip';
import { ErrorBanner } from '../components/ErrorBanner';
import { Notice, Sheet, Spinner, Stamp } from '../components/ui';
import { useAuth } from '../context/AuthContext';
import { getApiErrorMessage } from '../services/api';
import {
  fetchMyClinicCalls,
  type PatientCallHistoryItem,
} from '../services/care.service';
import { fetchPatientOverview, type PatientDashboardData } from '../services/patient.service';
import { formatAgo, formatLongDay } from '../utils/format';
import { CallSheet } from '../voice/CallSheet';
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
  const [waiting, setWaiting] = useState(0);
  const [history, setHistory] = useState<PatientCallHistoryItem[]>([]);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [data, calls] = await Promise.all([fetchPatientOverview(), fetchMyClinicCalls()]);
      setOverview(data);
      setWaiting(calls.waiting);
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

  // The clinic's phone calls happen away from this page, so look for news now and then.
  useEffect(() => {
    if (call.isActive) return;
    const timer = window.setInterval(() => void load(), 30_000);
    return () => window.clearInterval(timer);
  }, [call.isActive, load]);

  const phone = overview?.patient.userId.phone;
  const upcoming = overview?.upcomingAppointments ?? [];
  const recentFromClinic = history.filter((h) => h.status !== 'MISSED').slice(0, 3);

  return (
    <div className="space-y-8">
      <header>
        <p className="label">{formatLongDay(new Date())}</p>
        <h1 className="display mt-2 text-[2.5rem] text-ink sm:text-[3.2rem]">Namaste, {firstName}.</h1>
      </header>

      {error && <ErrorBanner message={error} onRetry={() => void load()} />}

      {overview && overview.stats.grantedConsents === 0 && (
        <Notice tone="wait">
          Your clinic cannot phone you with reminders or instructions yet.{' '}
          <Link to="/patient/profile" className="font-semibold underline underline-offset-2">
            Choose what it may call you about
          </Link>
          .
        </Notice>
      )}

      <CallSheet call={call} patientName={firstName} />

      {overview && waiting > 0 && (
        <Notice tone={phone ? 'pen' : 'wait'}>
          Your clinic has {waiting === 1 ? 'a message' : `${waiting} messages`} for you.{' '}
          {phone ? (
            <>
              CareLoop will phone you on <span className="num">{phone}</span> and read {waiting === 1 ? 'it' : 'them'} out.{' '}
            </>
          ) : (
            'CareLoop needs your phone number to call you with it. '
          )}
          <Link to="/patient/profile" className="font-semibold underline underline-offset-2">
            {phone ? 'Change number or ring now' : 'Add your number'}
          </Link>
        </Notice>
      )}

      <div className="grid gap-8 lg:grid-cols-[1.25fr_1fr]">
        <section>
          <div className="mb-4 flex items-baseline justify-between gap-4">
            <h2 className="title text-[1.5rem] text-ink">Your next visits</h2>
            <Link to="/patient/appointments" className="link">
              All appointments
            </Link>
          </div>
          {!overview ? (
            <Spinner label="Looking up your appointments" />
          ) : upcoming.length === 0 ? (
            <div className="rounded-card bg-well px-6 py-9">
              <p className="title text-[1.2rem] text-ink">You have nothing booked.</p>
              <p className="mt-1.5 text-ink-2">
                Tell the voice agent above who you want to see, or{' '}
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
          className="self-start"
        >
          {recentFromClinic.length === 0 ? (
            <p className="text-ink-2">
              When your doctor sends an instruction or answers a question, CareLoop phones you, reads it
              out, and keeps a copy here.
            </p>
          ) : (
            <ul className="space-y-5">
              {recentFromClinic.map((item) => (
                <li key={item._id}>
                  <div className="mb-1.5 flex items-baseline justify-between gap-3">
                    <span className="label">
                      {KIND_LABEL[item.kind]} · {item.doctorId?.name ?? item.clinicId?.name}
                    </span>
                    <span className="shrink-0 text-sm text-ink-3">
                      {formatAgo(item.deliveredAt ?? item.scheduledFor)}
                    </span>
                  </div>
                  {item.kind === 'FOLLOW_UP' ? (
                    <p className="text-ink-2">
                      You answered {item.questions.length}{' '}
                      {item.questions.length === 1 ? 'check-in question' : 'check-in questions'}.
                    </p>
                  ) : (
                    <p
                      className={`bubble ${
                        item.kind === 'APPOINTMENT_REMINDER' ? 'bubble-careloop' : 'bubble-doctor'
                      }`}
                    >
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
