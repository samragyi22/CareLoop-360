import { ArrowRight, Check, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { getHomePathForRole, useAuth } from '../context/AuthContext';
import { getHealthStatus, type HealthResponse } from '../services/auth.service';
import { BrandLogo, BrandMark } from './BrandLogo';
import { Stamp, VoiceBars } from './ui';

type Voice = 'patient' | 'careloop' | 'doctor';

const VOICES: Record<Voice, { name: string; dot: string }> = {
  patient: { name: 'Patient', dot: 'bg-patient text-ink' },
  careloop: { name: 'CareLoop', dot: 'bg-brand text-white' },
  doctor: { name: 'Doctor', dot: 'bg-doctor text-white' },
};

// Each step stands on the track in the colour of whoever acts. `place` runs the six of them
// clockwise: left to right along the top, then back along the bottom.
const LOOP: Array<{ by: Voice; title: string; body: string; place: string }> = [
  {
    by: 'patient',
    title: 'The patient speaks to the voice agent',
    body: 'In Hindi, English or the mix of both that people actually use. No forms, no menus.',
    place: 'lg:col-start-1 lg:row-start-1',
  },
  {
    by: 'careloop',
    title: 'CareLoop works out what is needed',
    body: 'A booking, a change, a question for the doctor, an update on how they feel. It asks for whatever is missing.',
    place: 'lg:col-start-2 lg:row-start-1',
  },
  {
    by: 'careloop',
    title: 'The right agent does the work',
    body: 'One agent handles appointments, one looks things up in the clinic directory, one takes the health update.',
    place: 'lg:col-start-3 lg:row-start-1',
  },
  {
    by: 'careloop',
    title: 'The result is checked',
    body: 'After anything is saved, CareLoop reads it back from the clinic’s records before telling the patient it is done.',
    place: 'lg:col-start-3 lg:row-start-3',
  },
  {
    by: 'doctor',
    title: 'The clinician decides',
    body: 'Questions and concerns wait in the doctor’s queue. Every medical answer is written by a person.',
    place: 'lg:col-start-2 lg:row-start-3',
  },
  {
    by: 'careloop',
    title: 'The calling agent phones the patient',
    body: 'It reads the doctor’s words exactly, checks they were understood, and returns any confusion to the clinic.',
    place: 'lg:col-start-1 lg:row-start-3',
  },
];

const DESKS = [
  {
    who: 'For patients',
    line: 'Say it in your own words. It reaches the doctor.',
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
  'Judge an emergency. It tells the caller to ring emergency services and alerts the clinic',
  'Book, move or cancel anything without a spoken yes',
  'Read out a message before checking who has answered',
  'Say something is done before the clinic’s records agree',
];

// One call, start to finish: what each of them said, and what CareLoop did in between.
const CALL: Array<{ by: 'patient' | 'careloop'; text: string; then?: string }> = [
  {
    by: 'patient',
    text: 'Mujhe kal shaam Dr. Mehta se milna hai.',
    then: 'Appointment agent found Dr. Mehta’s open times for tomorrow',
  },
  {
    by: 'careloop',
    text: 'Confirm kar lijiye: Dr. Ananya Mehta ke saath General Consultation, kal 6:00 PM. Kya main ise book kar doon?',
    then: 'Held 6:00 PM and read it back',
  },
  { by: 'patient', text: 'Haan, book kar do.', then: 'Saved the request after a spoken yes' },
  { by: 'careloop', text: 'Ho gaya. Maine clinic ke records mein check kar liya hai.' },
];

const BEAT_MS = 260;

function ExampleCall() {
  let beat = 0;
  const enter = () => ({ animationDelay: `${(beat += 1) * BEAT_MS}ms` });
  return (
    <div className="relative" role="group" aria-label="An example call">
      <div className="mb-6 flex items-center gap-3 text-white">
        <span className="flex h-12 items-center gap-3 rounded-full bg-white/12 pl-4 pr-5">
          <VoiceBars bars={5} className="h-5 text-patient" />
          <span className="font-semibold">On call</span>
          <span className="num text-white/85">01:12</span>
        </span>
        <span className="label text-white/75">Example call</span>
      </div>
      <ol className="space-y-3">
        {CALL.map((line) => (
          <li key={line.text} className="space-y-3">
            <div className={`flex ${line.by === 'patient' ? 'justify-end pl-10' : 'pr-10'}`}>
              <p
                className={`bubble animate-rise text-[1.1rem] ${
                  line.by === 'patient' ? 'bubble-patient bubble-right' : 'bubble-careloop'
                }`}
                style={enter()}
              >
                <span className="sr-only">{line.by === 'patient' ? 'Asha: ' : 'CareLoop: '}</span>
                {line.text}
              </p>
            </div>
            {line.then && (
              <p className="flex animate-rise items-center gap-2 text-[0.95rem] text-white/85" style={enter()}>
                <Check className="h-4 w-4 shrink-0 text-patient" strokeWidth={3.2} aria-hidden="true" />
                {line.then}
              </p>
            )}
          </li>
        ))}
      </ol>
      <p className="mt-5 w-fit animate-stamp" style={enter()}>
        <Stamp tone="good" large className="!bg-white !text-ok">
          Checked in clinic records
        </Stamp>
      </p>
    </div>
  );
}

function Track() {
  return (
    <div className="mt-12 grid gap-x-8 lg:mt-16 lg:grid-cols-3">
      <ol className="contents">
        {LOOP.map((step, index) => {
          const top = index < 3;
          return (
            <li
              key={step.title}
              className={`relative flex gap-5 pb-9 last:pb-0 lg:flex-col lg:items-center lg:gap-4 lg:pb-0 lg:text-center ${
                top ? 'lg:-mb-[29px] lg:justify-end' : 'lg:-mt-[29px]'
              } ${step.place}`}
            >
              {index < LOOP.length - 1 && (
                <span className="absolute bottom-0 left-[19px] top-4 w-2.5 bg-brand lg:hidden" aria-hidden="true" />
              )}
              <span
                className={`display num relative z-10 flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-[1.2rem] ring-[6px] ring-paper ${
                  VOICES[step.by].dot
                } ${top ? 'lg:order-last' : ''}`}
              >
                {index + 1}
              </span>
              <div className="max-w-[21rem]">
                <h3 className="title text-[1.3rem] text-ink">{step.title}</h3>
                <p className="mt-1.5 text-ink-2 lg:text-balance">{step.body}</p>
              </div>
            </li>
          );
        })}
      </ol>
      <div className="relative hidden h-[17rem] items-center justify-center rounded-full border-[10px] border-brand px-24 text-center lg:col-span-3 lg:row-start-2 lg:flex">
        <div className="absolute -inset-[5px] rounded-full" aria-hidden="true">
          <span className="loop-runner h-6 w-6 rounded-full border-4 border-paper bg-patient" />
        </div>
        <p className="title max-w-[40rem] text-[1.45rem] !leading-snug text-ink">
          Booking an appointment is the easy part. CareLoop is built around what happens next: the
          question nobody answered, the instruction nobody was sure about, the follow-up that was
          never made.
        </p>
      </div>
    </div>
  );
}

function DeskPoints({ points, rule }: { points: string[]; rule: string }) {
  return (
    <ul className="mt-6">
      {points.map((point) => (
        <li key={point} className={`border-t py-2.5 ${rule}`}>
          {point}
        </li>
      ))}
    </ul>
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

  const [patients, clinic, admins] = DESKS;

  return (
    <div className="min-h-screen">
      <div className="on-brand relative overflow-hidden rounded-b-[2.5rem] bg-brand text-white">
        <BrandMark
          className="pointer-events-none absolute -bottom-72 -right-60 h-[66rem] w-[66rem] text-white/[0.07]"
          dot="fill-transparent"
        />
        <header className="relative mx-auto flex h-20 max-w-[78rem] items-center justify-between px-5 sm:px-8">
          <BrandLogo onPanel />
          <nav className="flex items-center gap-1 sm:gap-2" aria-label="Main">
            <a href="#loop" className="btn btn-quiet btn-sm hidden md:inline-flex">
              How it works
            </a>
            <a href="#limits" className="btn btn-quiet btn-sm hidden md:inline-flex">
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
                <Link to="/register" className="btn btn-primary btn-sm hidden sm:inline-flex">
                  Create patient account
                </Link>
              </>
            )}
          </nav>
        </header>

        <section className="relative mx-auto grid max-w-[78rem] gap-14 px-5 pb-16 pt-10 sm:px-8 lg:grid-cols-[1.12fr_1fr] lg:items-center lg:gap-16 lg:pb-24 lg:pt-14">
          <div>
            <p className="font-medium text-white/85">Voice-first care coordination for clinics</p>
            <h1 className="display mt-5 text-[3.1rem] sm:text-[4.6rem] xl:text-[5.4rem]">
              Care that picks up the phone.
            </h1>
            <p className="display mt-6 text-[1.7rem] !leading-snug text-patient sm:text-[2.2rem]">
              बोलिए, क्लिनिक सुन रहा है।
            </p>
            <p className="mt-6 max-w-[35rem] text-[1.12rem] text-white/90">
              CareLoop answers your patients by voice in Hindi, English and Hinglish. It books and
              moves appointments, writes down how they are feeling, reads out the doctor’s
              instructions word for word, and calls back to check. Every medical decision stays with
              the doctor.
            </p>
            <div className="mt-9 flex flex-wrap items-center gap-3">
              <Link to="/register" className="btn btn-primary !px-7 !py-3.5 text-[1.08rem]">
                Try the patient line
                <ArrowRight className="h-5 w-5" aria-hidden="true" />
              </Link>
              <Link to="/login" className="btn btn-line !px-7 !py-3.5 text-[1.08rem]">
                Open the clinic desk
              </Link>
            </div>
          </div>
          <ExampleCall />
        </section>
      </div>

      <main>
        <section id="loop" className="mx-auto max-w-[78rem] scroll-mt-6 px-5 py-16 sm:px-8 lg:py-24">
          <div className="flex flex-wrap items-end justify-between gap-x-10 gap-y-5">
            <h2 className="display text-[2.5rem] text-ink sm:text-[3.4rem]">The loop, start to finish.</h2>
            <ul className="flex flex-wrap gap-x-6 gap-y-2" aria-label="Who acts at each step">
              {Object.values(VOICES).map((voice) => (
                <li key={voice.name} className="flex items-center gap-2 font-medium text-ink-2">
                  <span className={`h-4 w-4 rounded-full ${voice.dot}`} aria-hidden="true" />
                  {voice.name}
                </li>
              ))}
            </ul>
          </div>
          <p className="mt-5 max-w-2xl text-[1.1rem] text-ink-2 lg:hidden">
            Booking an appointment is the easy part. CareLoop is built around what happens next: the
            question nobody answered, the instruction nobody was sure about, the follow-up that was
            never made.
          </p>
          <Track />
        </section>

        <section className="mx-auto max-w-[78rem] px-5 pb-16 sm:px-8 lg:pb-24">
          <h2 className="display text-[2.5rem] text-ink sm:text-[3.4rem]">One system, three desks.</h2>
          <div className="mt-10 grid gap-5 lg:grid-cols-[1.1fr_1fr]">
            <div className="flex flex-col rounded-panel bg-patient p-7 text-ink sm:p-10 lg:row-span-2">
              <p className="font-semibold">{patients.who}</p>
              <h3 className="display mt-3 text-[2.3rem] sm:text-[3rem]">{patients.line}</h3>
              <div className="flex flex-1 items-center py-10">
                <VoiceBars bars={26} className="h-36 w-full justify-between text-ink [&>span]:!w-2" />
              </div>
              <div className="text-[1.05rem]">
                <DeskPoints points={patients.points} rule="border-ink/20" />
              </div>
            </div>
            <div className="rounded-panel border border-rule bg-sheet p-7 sm:p-9">
              <p className="font-semibold text-brand">{clinic.who}</p>
              <h3 className="title mt-2 text-[1.75rem] text-ink">{clinic.line}</h3>
              <div className="text-ink-2">
                <DeskPoints points={clinic.points} rule="border-rule" />
              </div>
            </div>
            <div className="rounded-panel bg-ink p-7 text-white sm:p-9">
              <p className="font-semibold text-white/75">{admins.who}</p>
              <h3 className="title mt-2 text-[1.75rem]">{admins.line}</h3>
              <div className="text-white/85">
                <DeskPoints points={admins.points} rule="border-white/18" />
              </div>
            </div>
          </div>
        </section>

        <section id="limits" className="on-brand scroll-mt-6 rounded-t-[2.5rem] bg-brand text-white">
          <div className="mx-auto grid max-w-[78rem] gap-10 px-5 py-16 sm:px-8 lg:grid-cols-[1fr_1.5fr] lg:gap-16 lg:py-24">
            <div>
              <h2 className="display text-[2.5rem] sm:text-[3.4rem]">What CareLoop will not do.</h2>
              <p className="mt-6 max-w-[26rem] text-[1.08rem] text-white/90">
                These are fixed rules in the software, checked before the language model is ever
                asked. A caller cannot talk their way around them.
              </p>
            </div>
            <ul>
              {NEVER.map((line) => (
                <li
                  key={line}
                  className="flex items-start gap-4 border-t border-white/22 py-4 text-[1.2rem] font-medium leading-snug last:border-b"
                >
                  <X className="mt-0.5 h-6 w-6 shrink-0 text-patient" strokeWidth={3} aria-hidden="true" />
                  {line}
                </li>
              ))}
            </ul>
          </div>
          <footer className="mx-auto flex max-w-[78rem] flex-col gap-4 px-5 pb-10 pt-2 sm:flex-row sm:items-center sm:justify-between sm:px-8">
            <BrandLogo onPanel />
            <p className="text-[0.95rem] text-white/75" aria-live="polite">
              {health
                ? `service ${health.status} · database ${health.database.state}`
                : unreachable
                  ? 'service unreachable — is the API running on port 4000?'
                  : 'checking service…'}
            </p>
          </footer>
        </section>
      </main>
    </div>
  );
}
