import { ArrowRight, Check, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { getHomePathForRole, useAuth } from '../context/AuthContext';
import { getHealthStatus, type HealthResponse } from '../services/auth.service';
import { BrandLogo } from './BrandLogo';
import { Stamp } from './ui';

const LOOP = [
  {
    title: 'The patient speaks',
    body: 'An ordinary call, in Hindi, English or the mix of both that people actually use. No app to learn.',
  },
  {
    title: 'CareLoop works out what is needed',
    body: 'A booking, a change, a question for the doctor, an update on how they feel. It asks for whatever is missing.',
  },
  {
    title: 'The right agent does the work',
    body: 'One agent handles appointments, one looks things up in the clinic directory, one takes the health update.',
  },
  {
    title: 'The result is checked',
    body: 'After anything is saved, CareLoop reads it back from the clinic’s records before telling the patient it is done.',
  },
  {
    title: 'The clinician decides',
    body: 'Questions and concerns wait in the doctor’s queue. Every medical answer is written by a person.',
  },
  {
    title: 'CareLoop calls back',
    body: 'It reads the doctor’s words exactly, checks they were understood, and returns any confusion to the clinic.',
  },
];

const DESKS = [
  {
    who: 'For patients',
    line: 'Call, say it in your own words, hang up.',
    points: [
      'Book, move or cancel a visit by voice',
      'Tell the clinic how you are feeling between visits',
      'Hear your doctor’s reply read out to you',
      'Decide which caregivers the clinic may keep informed',
    ],
  },
  {
    who: 'For the clinic',
    line: 'The front desk, minus the phone tag.',
    points: [
      'Today’s sheet, with what CareLoop booked overnight',
      'A queue of patient questions waiting for a clinician',
      'Instructions and check-in calls sent in two clicks',
      'A timeline for each patient: calls, updates, visits',
    ],
  },
  {
    who: 'For administrators',
    line: 'Who did what, and whether the loop closed.',
    points: [
      'Verify clinics and provision their staff',
      'See every escalation across clinics',
      'Call completion, escalation rate, missed follow-ups',
      'An audit log of every action, human or automated',
    ],
  },
];

const NEVER = [
  'Diagnose, or say whether a symptom is normal',
  'Suggest a medicine or change a dose',
  'Judge an emergency — it tells the caller to ring emergency services and alerts the clinic',
  'Book, move or cancel anything without a spoken yes',
  'Read out a message before checking who has answered',
  'Say something is done before the clinic’s records agree',
];

function SpecimenCall() {
  return (
    <div className="sheet sheet-stack relative overflow-hidden">
      <div className="flex items-center justify-between border-b border-rule px-5 py-3">
        <span className="flex items-center gap-2">
          <span className="h-2.5 w-2.5 rounded-full bg-signal" />
          <span className="label !text-signal-deep">On call</span>
          <span className="num ml-2 text-ink">01:12</span>
        </span>
        <span className="label">Specimen</span>
      </div>
      <div className="divide-y divide-rule/70 px-5">
        {[
          ['Asha', 'Mujhe kal shaam Dr. Mehta se milna hai.'],
          ['CareLoop', 'Confirm kar lijiye: Dr. Ananya Mehta ke saath General Consultation, kal 6:00 PM. Kya main ise book kar doon?'],
          ['Asha', 'Haan, book kar do.'],
          ['CareLoop', 'Ho gaya. Maine clinic ke records mein check kar liya hai.'],
        ].map(([who, text], index) => (
          <div key={index} className="grid grid-cols-[4.8rem_1fr] gap-x-4 py-2.5">
            <span className={`label pt-1 ${who === 'CareLoop' ? '!text-leaf' : ''}`}>{who}</span>
            <p className={who === 'CareLoop' ? 'text-ink' : 'text-ink-2'}>{text}</p>
          </div>
        ))}
      </div>
      <div className="border-t border-rule bg-well/45 px-5 py-4">
        <p className="label mb-2.5">What CareLoop did</p>
        <ul className="space-y-1.5 text-[0.93rem] text-ink-2">
          {[
            'Appointment agent — found Dr. Mehta’s open times for tomorrow',
            'Held 6:00 PM and read it back',
            'Saved the request after a spoken yes',
          ].map((step) => (
            <li key={step} className="flex gap-2.5">
              <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-leaf text-sheet">
                <Check className="h-2.5 w-2.5" strokeWidth={3.5} />
              </span>
              {step}
            </li>
          ))}
        </ul>
        <Stamp tone="good" large tilt className="absolute bottom-5 right-5">
          Checked in clinic records
        </Stamp>
      </div>
    </div>
  );
}

export function LandingView() {
  const { user } = useAuth();
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [unreachable, setUnreachable] = useState(false);

  useEffect(() => {
    let active = true;
    getHealthStatus()
      .then((res) => active && setHealth(res))
      .catch(() => active && setUnreachable(true));
    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="min-h-screen">
      <header className="mx-auto flex h-[4.5rem] max-w-[72rem] items-center justify-between px-5 sm:px-8">
        <BrandLogo />
        <nav className="flex items-center gap-2 sm:gap-5" aria-label="Main">
          <a href="#loop" className="hidden text-ink-2 hover:text-ink sm:inline">
            How it works
          </a>
          <a href="#limits" className="hidden text-ink-2 hover:text-ink sm:inline">
            What it will not do
          </a>
          {user ? (
            <Link to={getHomePathForRole(user.role)} className="btn btn-primary btn-sm">
              Open my page
            </Link>
          ) : (
            <>
              <Link to="/login" className="btn btn-quiet btn-sm">
                Sign in
              </Link>
              <Link to="/register" className="btn btn-primary btn-sm">
                Create patient account
              </Link>
            </>
          )}
        </nav>
      </header>

      <main>
        <section className="mx-auto grid max-w-[72rem] gap-10 px-5 pb-16 pt-8 sm:px-8 lg:grid-cols-[1.05fr_1fr] lg:items-center lg:gap-14 lg:pb-24 lg:pt-14">
          <div>
            <p className="label">Voice-first care coordination for clinics</p>
            <h1 className="display mt-4 text-[3rem] text-ink sm:text-[4.4rem]">
              Care that picks up the phone.
            </h1>
            <p className="mt-3 font-display text-[1.6rem] text-leaf sm:text-[1.9rem]">
              बोलिए, क्लिनिक सुन रहा है।
            </p>
            <p className="mt-6 max-w-[34rem] text-[1.08rem] text-ink-2">
              CareLoop answers your patients by voice in Hindi, English and Hinglish. It books and
              moves appointments, writes down how they are feeling, reads out the doctor’s
              instructions word for word, and calls back to check. Every medical decision stays with
              the doctor.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <Link to="/register" className="btn btn-primary">
                Try the patient line
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
              <Link to="/login" className="btn btn-line">
                Open the clinic desk
              </Link>
            </div>
          </div>
          <SpecimenCall />
        </section>

        <section id="loop" className="border-y border-ink bg-sheet">
          <div className="mx-auto max-w-[72rem] px-5 py-14 sm:px-8 lg:py-20">
            <div className="grid gap-8 lg:grid-cols-[0.8fr_2fr]">
              <div>
                <p className="label">How it works</p>
                <h2 className="title mt-2 text-[2.2rem] text-ink">The loop, start to finish.</h2>
                <p className="mt-3 text-ink-2">
                  Booking an appointment is the easy part. CareLoop is built around what happens
                  next: the question nobody answered, the instruction nobody was sure about, the
                  follow-up that was never made.
                </p>
              </div>
              <ol className="margin-rule">
                {LOOP.map((step, index) => (
                  <li
                    key={step.title}
                    className="grid grid-cols-[2.6rem_1fr] border-b border-rule py-4 last:border-b-0"
                  >
                    <span className="num pt-0.5 text-[0.95rem] text-ink-3">
                      {String(index + 1).padStart(2, '0')}
                    </span>
                    <div className="pl-5">
                      <h3 className="title text-[1.2rem] text-ink">{step.title}</h3>
                      <p className="mt-0.5 text-ink-2">{step.body}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </div>
          </div>
        </section>

        <section className="mx-auto max-w-[72rem] px-5 py-14 sm:px-8 lg:py-20">
          <p className="label">One system, three desks</p>
          <div className="mt-5 grid gap-10 md:grid-cols-3 md:gap-0 md:divide-x md:divide-rule">
            {DESKS.map((desk, index) => (
              <div key={desk.who} className={index === 0 ? 'md:pr-8' : index === 2 ? 'md:pl-8' : 'md:px-8'}>
                <p className="label !text-leaf">{desk.who}</p>
                <h3 className="title mt-2 text-[1.5rem] text-ink">{desk.line}</h3>
                <ul className="mt-4 space-y-2 text-ink-2">
                  {desk.points.map((point) => (
                    <li key={point} className="border-t border-rule pt-2">
                      {point}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </section>

        <section id="limits" className="bg-spine text-paper">
          <div className="mx-auto grid max-w-[72rem] gap-8 px-5 py-14 sm:px-8 lg:grid-cols-[0.8fr_2fr] lg:py-20">
            <div>
              <p className="label !text-paper/55">Where the line is</p>
              <h2 className="title mt-2 text-[2.2rem]">What CareLoop will not do.</h2>
              <p className="mt-3 text-paper/75">
                These are fixed rules in the software, checked before the language model is ever
                asked. A caller cannot talk their way around them.
              </p>
            </div>
            <ul className="grid gap-x-10 sm:grid-cols-2">
              {NEVER.map((line) => (
                <li key={line} className="flex gap-3 border-t border-paper/20 py-3.5">
                  <X className="mt-1 h-4 w-4 shrink-0 text-[#f0a48c]" strokeWidth={2.8} aria-hidden="true" />
                  <span>{line}</span>
                </li>
              ))}
            </ul>
          </div>
        </section>
      </main>

      <footer className="mx-auto flex max-w-[72rem] flex-col gap-3 px-5 py-8 text-sm text-ink-3 sm:flex-row sm:items-center sm:justify-between sm:px-8">
        <BrandLogo />
        <p className="num text-xs" aria-live="polite">
          {health
            ? `service ${health.status} · database ${health.database.state}`
            : unreachable
              ? 'service unreachable — is the API running on port 4000?'
              : 'checking service…'}
        </p>
      </footer>
    </div>
  );
}
