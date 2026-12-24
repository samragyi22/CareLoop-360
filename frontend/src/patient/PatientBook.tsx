import { Check } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { AppointmentSlip } from '../components/AppointmentSlip';
import { DayPicker, OpenTimes, longDay } from '../components/SlotPicker';
import { EmptyState } from '../components/EmptyState';
import { ErrorBanner } from '../components/ErrorBanner';
import { Button, Field, PageHeader, Select, Spinner, Stamp, Textarea } from '../components/ui';
import { getApiErrorMessage } from '../services/api';
import {
  fetchCatalogDoctors,
  fetchCatalogServices,
  fetchDoctorSlots,
  fetchVerifiedClinics,
  requestAppointment,
} from '../services/patient.service';
import type {
  AppointmentRecord,
  ClinicRecord,
  DoctorRecord,
  ServiceRecord,
  TimeSlot,
} from '../services/types';
import { formatClock, formatLongDay, formatRelativeDay } from '../utils/format';

// Up to this many options are shown as rows to tap; beyond it a dropdown is easier to scan.
const MAX_ROWS = 8;

function TickBox({ checked }: { checked: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`mt-[0.3rem] flex h-[1.15rem] w-[1.15rem] shrink-0 items-center justify-center rounded-[2px] border-[1.5px] bg-sheet ${
        checked ? 'border-leaf text-leaf' : 'border-ink-3 text-transparent'
      }`}
    >
      <Check className="h-3.5 w-3.5" strokeWidth={3.2} />
    </span>
  );
}

interface Choice {
  id: string;
  name: string;
  detail?: string;
}

// One question answered by tapping a row. Once answered it folds down to the answer alone.
function Pick({
  legend,
  choices,
  value,
  open,
  onPick,
  onReopen,
}: {
  legend: string;
  choices: Choice[];
  value: string;
  open: boolean;
  onPick: (id: string) => void;
  onReopen: () => void;
}) {
  const chosen = choices.find((choice) => choice.id === value);

  if (choices.length > MAX_ROWS) {
    return (
      <Field label={legend}>
        <Select value={value} onChange={(e) => onPick(e.target.value)}>
          <option value="">Please choose</option>
          {choices.map((choice) => (
            <option key={choice.id} value={choice.id}>
              {choice.detail ? `${choice.name} — ${choice.detail}` : choice.name}
            </option>
          ))}
        </Select>
      </Field>
    );
  }

  if (chosen && !open) {
    return (
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <TickBox checked />
          <div className="min-w-0">
            <p className="title text-[1.14rem] text-ink">{chosen.name}</p>
            {chosen.detail && <p className="mt-0.5 text-ink-2">{chosen.detail}</p>}
          </div>
        </div>
        <Button small onClick={onReopen} aria-label={`Change ${legend.toLowerCase()}`}>
          Change
        </Button>
      </div>
    );
  }

  return (
    <div role="radiogroup" aria-label={legend} className="space-y-2">
      {choices.map((choice) => {
        const selected = choice.id === value;
        return (
          <button
            key={choice.id}
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={() => onPick(choice.id)}
            className={`flex w-full items-start gap-3 rounded-[3px] border px-4 py-3.5 text-left transition-colors ${
              selected ? 'border-leaf bg-leaf-wash' : 'border-rule-2 bg-sheet hover:border-ink'
            }`}
          >
            <TickBox checked={selected} />
            <span className="min-w-0">
              <span className="title block text-[1.14rem] text-ink">{choice.name}</span>
              {choice.detail && <span className="mt-0.5 block text-ink-2">{choice.detail}</span>}
            </span>
          </button>
        );
      })}
    </div>
  );
}

type StepState = 'waiting' | 'open' | 'done';

// A numbered line of the form. It stays a bare question until the one before it is answered.
function Step({
  number,
  question,
  hint,
  state,
  innerRef,
  children,
}: {
  number: number;
  question: string;
  hint?: ReactNode;
  state: StepState;
  innerRef: (el: HTMLElement | null) => void;
  children: ReactNode;
}) {
  const waiting = state === 'waiting';
  return (
    <section
      ref={innerRef}
      aria-labelledby={`book-step-${number}`}
      className={`grid scroll-mt-32 gap-x-8 gap-y-4 border-b border-rule md:grid-cols-[13rem_1fr] ${
        waiting ? 'py-4' : 'py-6'
      }`}
    >
      <div className="flex items-baseline gap-3">
        <span
          className={`num w-4 shrink-0 text-[0.95rem] ${
            waiting ? 'text-ink-3' : state === 'done' ? 'text-leaf' : 'text-ink'
          }`}
        >
          {number}
        </span>
        <div className="min-w-0">
          <h2
            id={`book-step-${number}`}
            className={`title text-[1.28rem] ${waiting ? 'text-ink-3' : 'text-ink'}`}
          >
            {question}
          </h2>
          {hint && !waiting && <p className="mt-0.5 text-sm text-ink-3">{hint}</p>}
        </div>
      </div>
      {!waiting && <div className="min-w-0">{children}</div>}
    </section>
  );
}

// What the request will look like once sent: the same token slip, not yet stamped by the clinic.
function DraftSlip({
  clinic,
  doctor,
  service,
  slot,
}: {
  clinic: ClinicRecord;
  doctor: DoctorRecord;
  service: ServiceRecord;
  slot: TimeSlot;
}) {
  const clock = formatClock(slot.start, slot.timezone);
  const preparation = (service.preparationInstructions || '').trim();
  return (
    <article className="slip flex" style={{ ['--tear' as string]: '6.6rem' }}>
      <div className="flex w-[6.6rem] shrink-0 flex-col items-center justify-center px-2 py-5 text-center">
        <span className="label">{formatRelativeDay(slot.start, slot.timezone)}</span>
        <span className="num mt-1.5 text-[1.45rem] font-medium leading-none text-ink">
          {clock.replace(/\s?(am|pm)/, '')}
        </span>
        <span className="label mt-1">{clock.slice(-2)}</span>
      </div>
      <div className="slip-tear min-w-0 flex-1 px-5 py-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="title text-[1.18rem] text-ink">{service.name}</h3>
            <p className="text-ink-2">
              {doctor.name}
              {doctor.specialty ? `, ${doctor.specialty}` : ''}
            </p>
            <p className="text-sm text-ink-3">{clinic.name}</p>
          </div>
          <Stamp tone="mute">Not sent yet</Stamp>
        </div>
        <p className="num mt-2 text-[0.95rem] text-ink">{formatLongDay(slot.start, slot.timezone)}</p>
        {service.durationMinutes > 0 && (
          <p className="text-sm text-ink-3">About {service.durationMinutes} minutes</p>
        )}
        {preparation && (
          <p className="mt-3 border-t border-dashed border-rule-2 pt-2.5 text-[0.95rem] text-ink-2">
            <span className="label mr-2">Before you come</span>
            {preparation}
          </p>
        )}
      </div>
    </article>
  );
}

type Trouble = { at: 'clinics' | 'details' | 'times' | 'send'; message: string };

export function PatientBook() {
  const [clinics, setClinics] = useState<ClinicRecord[]>([]);
  const [doctors, setDoctors] = useState<DoctorRecord[]>([]);
  const [services, setServices] = useState<ServiceRecord[]>([]);
  const [slots, setSlots] = useState<TimeSlot[]>([]);

  const [clinicId, setClinicId] = useState('');
  const [doctorId, setDoctorId] = useState('');
  const [serviceId, setServiceId] = useState('');
  const [date, setDate] = useState('');
  const [selectedSlot, setSelectedSlot] = useState<TimeSlot | null>(null);
  const [reason, setReason] = useState('');

  const [loadingClinics, setLoadingClinics] = useState(true);
  const [loadingClinicDetails, setLoadingClinicDetails] = useState(false);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<Trouble | null>(null);

  // Which answered question the patient has gone back to, and how often a failed load was retried.
  const [reopened, setReopened] = useState<1 | 2 | 3 | null>(null);
  const [detailsAttempt, setDetailsAttempt] = useState(0);
  const [slotsAttempt, setSlotsAttempt] = useState(0);
  const [sent, setSent] = useState<AppointmentRecord | null>(null);

  const loadClinics = useCallback(async () => {
    setLoadingClinics(true);
    setError(null);
    try {
      setClinics(await fetchVerifiedClinics());
    } catch (err) {
      setError({ at: 'clinics', message: getApiErrorMessage(err, 'We could not load the list of clinics.') });
    } finally {
      setLoadingClinics(false);
    }
  }, []);

  useEffect(() => {
    void loadClinics();
  }, [loadClinics]);

  useEffect(() => {
    setDoctorId('');
    setServiceId('');
    setDoctors([]);
    setServices([]);
    setSlots([]);
    setSelectedSlot(null);
    if (!clinicId) return;

    let active = true;
    setLoadingClinicDetails(true);
    setError(null);
    Promise.all([fetchCatalogDoctors(clinicId), fetchCatalogServices(clinicId)])
      .then(([docList, svcList]) => {
        if (!active) return;
        setDoctors(docList);
        setServices(svcList);
      })
      .catch((err) => {
        if (active) {
          setError({
            at: 'details',
            message: getApiErrorMessage(err, 'We could not load this clinic’s doctors and services.'),
          });
        }
      })
      .finally(() => {
        if (active) setLoadingClinicDetails(false);
      });

    return () => {
      active = false;
    };
  }, [clinicId, detailsAttempt]);

  useEffect(() => {
    setSlots([]);
    setSelectedSlot(null);
    if (!doctorId || !serviceId || !date) return;

    let active = true;
    setLoadingSlots(true);
    setError(null);
    fetchDoctorSlots(doctorId, serviceId, date)
      .then((res) => {
        if (active) setSlots(res.slots);
      })
      .catch((err) => {
        if (active) {
          setError({ at: 'times', message: getApiErrorMessage(err, 'We could not check the open times.') });
        }
      })
      .finally(() => {
        if (active) setLoadingSlots(false);
      });

    return () => {
      active = false;
    };
  }, [doctorId, serviceId, date, slotsAttempt]);

  const clinic = clinics.find((c) => c._id === clinicId);
  const doctor = doctors.find((d) => d._id === doctorId);
  const service = services.find((s) => s._id === serviceId);
  const preparation = (service?.preparationInstructions || '').trim();

  // The first question still unanswered. When it changes, bring that line of the form into view.
  const current = !clinic ? 1 : !doctor ? 2 : !service ? 3 : !date ? 4 : !selectedSlot ? 5 : 6;
  const stepRefs = useRef<Record<number, HTMLElement | null>>({});
  const lastStep = useRef(current);
  useEffect(() => {
    if (lastStep.current === current) return;
    lastStep.current = current;
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    stepRefs.current[current]?.scrollIntoView({ block: 'nearest', behavior: calm ? 'auto' : 'smooth' });
  }, [current]);
  const stepRef = (number: number) => (el: HTMLElement | null) => {
    stepRefs.current[number] = el;
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedSlot) {
      setError({ at: 'send', message: 'Please pick a time first.' });
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const appointment = await requestAppointment({
        clinicId,
        doctorId,
        serviceId,
        appointmentDate: selectedSlot.start,
        timezone: selectedSlot.timezone,
        reason: reason.trim() || undefined,
      });
      setSent(appointment);
      window.scrollTo({ top: 0 });
    } catch (err) {
      setError({
        at: 'send',
        message: getApiErrorMessage(err, 'We could not send your request. Please try again.'),
      });
    } finally {
      setSubmitting(false);
    }
  };

  const bookAnother = () => {
    setSent(null);
    setClinicId('');
    setDate('');
    setReason('');
    setReopened(null);
    setError(null);
  };

  if (sent) {
    return (
      <div>
        <PageHeader eyebrow="New appointment" title="Book a visit" />
        <section className="sheet sheet-stack max-w-[42rem] px-5 py-7 sm:px-8">
          <Stamp tone="good" large tilt className="animate-stamp">
            Request sent
          </Stamp>
          <h2 className="title mt-5 text-[1.5rem] text-ink">
            Your request is with {sent.clinicId?.name ?? 'the clinic'}
          </h2>
          <p className="mt-2 max-w-xl text-ink-2">
            The clinic still has to confirm this time, so please do not set out until they have. You
            will see the stamp below change to “Confirmed” under My appointments.
          </p>
          <div className="mt-6">
            <AppointmentSlip appointment={sent} />
          </div>
          <div className="mt-7 flex flex-wrap items-center gap-3">
            <Link to="/patient/appointments" className="btn btn-primary">
              My appointments
            </Link>
            <Button onClick={bookAnother}>Book another</Button>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        eyebrow="New appointment"
        title="Book a visit"
        lede="Answer a few short questions and we will send your request to the clinic."
      />
      <p className="-mt-2 mb-6 text-ink-3">
        Rather say it than tap it?{' '}
        <Link to="/patient" className="link">
          Call CareLoop from your home page
        </Link>{' '}
        and ask for the same visit.
      </p>

      {error?.at === 'clinics' && <ErrorBanner message={error.message} onRetry={() => void loadClinics()} />}

      {loadingClinics ? (
        <Spinner label="Finding clinics" />
      ) : clinics.length === 0 ? (
        error?.at !== 'clinics' && (
          <EmptyState
            title="No clinics are taking requests yet"
            description="A clinic appears here once CareLoop has checked it. Please look again a little later."
            action={
              <Link to="/patient" className="btn btn-line">
                Back to my home page
              </Link>
            }
          />
        )
      ) : (
        <div className="max-w-[54rem] border-t border-rule">
          <Step
            number={1}
            question="Which clinic?"
            state={clinic && reopened !== 1 ? 'done' : 'open'}
            innerRef={stepRef(1)}
          >
            <Pick
              legend="Clinic"
              choices={clinics.map((c) => ({
                id: c._id,
                name: c.name,
                detail: [c.address?.street, c.address?.city].filter(Boolean).join(', '),
              }))}
              value={clinicId}
              open={reopened === 1}
              onPick={(id) => {
                setClinicId(id);
                setReopened(null);
              }}
              onReopen={() => setReopened(1)}
            />
          </Step>

          <Step
            number={2}
            question="Which doctor?"
            state={!clinic ? 'waiting' : doctor && reopened !== 2 ? 'done' : 'open'}
            innerRef={stepRef(2)}
          >
            {loadingClinicDetails ? (
              <Spinner label={`Finding the doctors at ${clinic?.name ?? 'this clinic'}`} />
            ) : error?.at === 'details' ? (
              <ErrorBanner message={error.message} onRetry={() => setDetailsAttempt((n) => n + 1)} />
            ) : doctors.length === 0 ? (
              <EmptyState
                title="No doctors listed here yet"
                description={`${clinic?.name ?? 'This clinic'} has not added its doctors to CareLoop. Another clinic may be able to see you.`}
                action={<Button onClick={() => setReopened(1)}>Choose another clinic</Button>}
              />
            ) : (
              <Pick
                legend="Doctor"
                choices={doctors.map((d) => ({ id: d._id, name: d.name, detail: d.specialty }))}
                value={doctorId}
                open={reopened === 2}
                onPick={(id) => {
                  setDoctorId(id);
                  setReopened(null);
                }}
                onReopen={() => setReopened(2)}
              />
            )}
          </Step>

          <Step
            number={3}
            question="What for?"
            state={!doctor ? 'waiting' : service && reopened !== 3 ? 'done' : 'open'}
            innerRef={stepRef(3)}
          >
            {services.length === 0 ? (
              <EmptyState
                title="No kinds of visit listed yet"
                description={`${clinic?.name ?? 'This clinic'} has not said what it offers on CareLoop. Another clinic may be able to help.`}
                action={<Button onClick={() => setReopened(1)}>Choose another clinic</Button>}
              />
            ) : (
              <>
                <Pick
                  legend="Kind of visit"
                  choices={services.map((s) => ({
                    id: s._id,
                    name: s.name,
                    detail: [`About ${s.durationMinutes} minutes`, (s.description || '').trim()]
                      .filter(Boolean)
                      .join('. '),
                  }))}
                  value={serviceId}
                  open={reopened === 3}
                  onPick={(id) => {
                    setServiceId(id);
                    setReopened(null);
                  }}
                  onReopen={() => setReopened(3)}
                />
                {preparation && (
                  <p className="mt-3.5 border-t border-dashed border-rule-2 pt-2.5 text-[0.95rem] text-ink-2">
                    <span className="label mr-2">Before you come</span>
                    {preparation}
                  </p>
                )}
              </>
            )}
          </Step>

          <Step
            number={4}
            question="Which day?"
            state={!service ? 'waiting' : date ? 'done' : 'open'}
            innerRef={stepRef(4)}
          >
            <DayPicker value={date} onChange={setDate} wide />
          </Step>

          <Step
            number={5}
            question="Pick a time"
            hint={date ? longDay(date) : undefined}
            state={!service || !date ? 'waiting' : selectedSlot ? 'done' : 'open'}
            innerRef={stepRef(5)}
          >
            {error?.at === 'times' ? (
              <ErrorBanner message={error.message} onRetry={() => setSlotsAttempt((n) => n + 1)} />
            ) : (
              <OpenTimes
                day={date}
                doctorName={doctor?.name}
                loading={loadingSlots}
                slots={slots}
                value={selectedSlot}
                onChange={setSelectedSlot}
                onDayChange={setDate}
              />
            )}
          </Step>

          <Step
            number={6}
            question="Check and send"
            hint="Nothing is sent until you press the button."
            state={clinic && doctor && service && selectedSlot ? 'open' : 'waiting'}
            innerRef={stepRef(6)}
          >
            {clinic && doctor && service && selectedSlot && (
              <form onSubmit={handleSubmit}>
                <DraftSlip clinic={clinic} doctor={doctor} service={service} slot={selectedSlot} />
                <Field
                  label="Note for the clinic (optional)"
                  hint="For example, what the visit is about."
                  className="mt-5"
                >
                  <Textarea
                    rows={2}
                    maxLength={500}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  />
                </Field>
                {error?.at === 'send' && (
                  <div className="mt-4">
                    <ErrorBanner message={error.message} />
                  </div>
                )}
                <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2">
                  <Button type="submit" variant="primary" loading={submitting}>
                    Request this appointment
                  </Button>
                  <p className="text-sm text-ink-3">The clinic will confirm the time before it is final.</p>
                </div>
              </form>
            )}
          </Step>
        </div>
      )}
    </div>
  );
}
