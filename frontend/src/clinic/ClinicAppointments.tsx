import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { EmptyState } from '../components/EmptyState';
import { ErrorBanner } from '../components/ErrorBanner';
import { Modal } from '../components/Modal';
import { Pagination } from '../components/Pagination';
import {
  getAppointmentStatusLabel,
  getAppointmentStatusTone,
  getConfirmationLabel,
  StatusPill,
  type BadgeTone,
} from '../components/StatusPill';
import {
  Button,
  Field,
  Input,
  PageHeader,
  Select,
  Sheet,
  Spinner,
  Stamp,
  Tabs,
  Textarea,
  type StampTone,
} from '../components/ui';
import { getApiErrorMessage } from '../services/api';
import {
  fetchClinicAppointmentDetail,
  fetchClinicAppointments,
  fetchClinicDoctors,
  rescheduleClinicAppointment,
  updateClinicAppointmentStatus,
} from '../services/clinic.service';
import type {
  AppointmentRecord,
  AppointmentStatus,
  CommunicationChannel,
  ConsentPurpose,
  ConsentRecord,
  DoctorRecord,
  PaginationMeta,
  PatientProfileRecord,
} from '../services/types';
import { formatClock, formatDay, formatLongDay, formatRelativeDay } from '../utils/format';
import { zonedInputToIso } from '../utils/timezone';

type StatusFilter = '' | AppointmentStatus;
type NextStatus = 'PENDING' | 'CONFIRMED' | 'REJECTED' | 'CANCELLED' | 'COMPLETED' | 'NO_SHOW';

// The register's index tabs, in the order a visit moves through them.
const STATUS_ORDER: AppointmentStatus[] = [
  'REQUESTED',
  'PENDING',
  'CONFIRMED',
  'RESCHEDULED',
  'COMPLETED',
  'NO_SHOW',
  'CANCELLED',
  'REJECTED',
];

const STATUS_TABS: Array<{ value: StatusFilter; label: string }> = [
  { value: '', label: 'All' },
  ...STATUS_ORDER.map((status) => ({ value: status, label: getAppointmentStatusLabel(status) })),
];

// Appointments the clinic can still act on. The rest are closed entries.
const OPEN_STATUSES: AppointmentStatus[] = ['REQUESTED', 'PENDING', 'CONFIRMED', 'RESCHEDULED'];

const STAMP_TONE: Record<BadgeTone, StampTone> = {
  ok: 'good',
  warn: 'wait',
  error: 'alert',
  info: 'pen',
  neutral: 'mute',
};

// Listed in the order a patient meets them.
const CONSENT_ORDER: ConsentPurpose[] = [
  'APPOINTMENT_REMINDERS',
  'PREPARATION_INSTRUCTIONS',
  'FOLLOW_UP_CALLS',
  'ADMINISTRATIVE_UPDATES',
  'VOICE_RECORDING',
];

const CONSENT_LABEL: Record<ConsentPurpose, string> = {
  APPOINTMENT_REMINDERS: 'reminders',
  PREPARATION_INSTRUCTIONS: 'preparation instructions',
  FOLLOW_UP_CALLS: 'check-in calls',
  ADMINISTRATIVE_UPDATES: 'clinic messages',
  VOICE_RECORDING: 'keeping a written record of calls',
};

const CHANNEL_LABEL: Record<CommunicationChannel, string> = {
  VOICE_CALL: 'by phone',
  BROWSER_VOICE: 'on CareLoop calls',
  SMS: 'by SMS',
  EMAIL: 'by email',
};

function getPatientInfo(patient: PatientProfileRecord | string) {
  if (typeof patient === 'string') return { id: patient || null, name: 'Patient', email: '', phone: '' };
  return {
    id: patient?._id ?? null,
    name: patient?.userId?.name ?? 'Patient',
    email: patient?.userId?.email ?? '',
    phone: patient?.userId?.phone ?? '',
  };
}

// "Asia/Kolkata" as people say it: "India Standard Time".
function zoneName(timeZone: string): string {
  try {
    const parts = new Intl.DateTimeFormat('en-IN', { timeZone, timeZoneName: 'long' }).formatToParts(new Date());
    return parts.find((part) => part.type === 'timeZoneName')?.value ?? timeZone;
  } catch {
    return timeZone;
  }
}

function isKnownZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-IN', { timeZone });
    return true;
  } catch {
    return false;
  }
}

// formatLongDay leaves the year out; add it back when the visit is not this year.
function yearUnlessThisYear(iso: string, timeZone: string): string {
  const date = new Date(iso);
  let year = String(date.getFullYear());
  try {
    year = new Intl.DateTimeFormat('en-IN', { year: 'numeric', timeZone }).format(date);
  } catch {
    // An unknown time zone: the local year is close enough.
  }
  return year === String(new Date().getFullYear()) ? '' : ` ${year}`;
}

// "reminders and check-in calls on CareLoop calls; clinic messages by email"
function describeConsents(consents: ConsentRecord[]): string {
  const sorted = [...consents].sort(
    (a, b) => CONSENT_ORDER.indexOf(a.consentPurpose) - CONSENT_ORDER.indexOf(b.consentPurpose)
  );
  const byChannel = new Map<string, string[]>();
  for (const consent of sorted) {
    const what = CONSENT_LABEL[consent.consentPurpose] ?? 'other contact';
    // Keeping a record is not a way of reaching the patient, so it stands on its own.
    const how =
      consent.consentPurpose === 'VOICE_RECORDING' ? '' : (CHANNEL_LABEL[consent.communicationChannel] ?? '');
    const list = byChannel.get(how) ?? [];
    if (!list.includes(what)) list.push(what);
    byChannel.set(how, list);
  }
  return [...byChannel.entries()]
    .map(([how, list]) => {
      const joined = list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}` : list[0];
      return how ? `${joined} ${how}` : joined;
    })
    .join('; ');
}

function PatientName({ id, name }: { id: string | null; name: string }) {
  return id ? (
    <Link to={`/clinic/patients/${id}`} className="link">
      {name}
    </Link>
  ) : (
    <span className="font-semibold text-ink">{name}</span>
  );
}

// What the patient has and has not agreed to hear from the clinic, in plain sentences.
function ConsentSummary({ consents }: { consents: ConsentRecord[] }) {
  if (consents.length === 0) {
    return <p className="text-ink-3">Nothing recorded yet about how this patient wants to be contacted.</p>;
  }
  const groups: Array<{ label: string; tone: string; consents: ConsentRecord[] }> = [
    {
      label: 'Agreed to',
      tone: 'text-ok',
      consents: consents.filter((c) => c.status === 'GRANTED'),
    },
    {
      label: 'Said no to',
      tone: 'text-signal-deep',
      consents: consents.filter((c) => c.status === 'REVOKED'),
    },
    {
      label: 'Not answered yet',
      tone: 'text-ink-3',
      consents: consents.filter((c) => c.status === 'PENDING'),
    },
  ];
  return (
    <ul className="space-y-1">
      {groups
        .filter((group) => group.consents.length > 0)
        .map((group) => (
          <li key={group.label} className="text-ink-2">
            <span className={`mr-2 font-semibold ${group.tone}`}>{group.label}</span>
            {describeConsents(group.consents)}
          </li>
        ))}
    </ul>
  );
}

export function ClinicAppointments() {
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('');
  const [doctorFilter, setDoctorFilter] = useState('');
  const [page, setPage] = useState(1);
  const [doctors, setDoctors] = useState<DoctorRecord[]>([]);
  const [items, setItems] = useState<AppointmentRecord[]>([]);
  const [pagination, setPagination] = useState<PaginationMeta>({
    page: 1,
    limit: 15,
    total: 0,
    totalPages: 1,
  });
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [detailTarget, setDetailTarget] = useState<AppointmentRecord | null>(null);
  const [detailConsents, setDetailConsents] = useState<ConsentRecord[]>([]);
  const [prepDraft, setPrepDraft] = useState('');
  const [reasonDraft, setReasonDraft] = useState('');
  const [actionLoading, setActionLoading] = useState(false);
  // Which button was pressed, and what went wrong, shown inside the open appointment.
  const [pendingAction, setPendingAction] = useState<NextStatus | 'MOVE' | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [openingId, setOpeningId] = useState<string | null>(null);

  const [rescheduleDate, setRescheduleDate] = useState('');
  const [rescheduleTz, setRescheduleTz] = useState('UTC');

  // `quiet` is the timed refresh: the list is not dimmed while it runs.
  const loadData = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    setError(null);
    try {
      const [apptRes, docRes] = await Promise.all([
        fetchClinicAppointments({
          status: statusFilter || undefined,
          doctorId: doctorFilter || undefined,
          page,
          limit: 15,
        }),
        fetchClinicDoctors(1),
      ]);
      setItems(apptRes.items);
      setPagination(apptRes.pagination);
      setDoctors(docRes.items);
      setLoaded(true);
    } catch (err) {
      setError(getApiErrorMessage(err, 'We could not open the register. Please try again.'));
    } finally {
      setLoading(false);
    }
  }, [statusFilter, doctorFilter, page]);

  // A visit booked by voice or from the patient's own page appears here without a reload.
  useEffect(() => {
    void loadData();
    const timer = window.setInterval(() => void loadData(true), 30_000);
    return () => window.clearInterval(timer);
  }, [loadData]);

  const openDetail = async (appt: AppointmentRecord) => {
    setError(null);
    setOpeningId(appt._id);
    try {
      const detail = await fetchClinicAppointmentDetail(appt._id);
      setDetailTarget(detail.appointment);
      setDetailConsents(detail.consents);
      setPrepDraft(detail.appointment.preparationInstructions ?? '');
      setReasonDraft(detail.appointment.statusReason ?? '');
      setRescheduleTz(detail.appointment.timezone || 'UTC');
      setRescheduleDate('');
      setActionError(null);
    } catch (err) {
      setError(getApiErrorMessage(err, 'We could not open that appointment. Please try again.'));
    } finally {
      setOpeningId(null);
    }
  };

  const applyStatus = async (nextStatus: NextStatus) => {
    if (!detailTarget) return;
    setActionLoading(true);
    setPendingAction(nextStatus);
    setActionError(null);
    try {
      const updated = await updateClinicAppointmentStatus(detailTarget._id, {
        status: nextStatus,
        statusReason: reasonDraft.trim() || undefined,
        preparationInstructions: prepDraft.trim(),
      });
      setDetailTarget(updated.appointment);
      setDetailConsents(updated.consents);
      await loadData();
    } catch (err) {
      setActionError(getApiErrorMessage(err, 'That change did not go through. Please try again.'));
    } finally {
      setActionLoading(false);
      setPendingAction(null);
    }
  };

  const handleReschedule = async () => {
    if (!detailTarget || !rescheduleDate) return;
    if (!isKnownZone(rescheduleTz.trim())) {
      setActionError('We do not recognise that time zone. Write it like Asia/Kolkata.');
      return;
    }
    setActionLoading(true);
    setPendingAction('MOVE');
    setActionError(null);
    try {
      const iso = zonedInputToIso(rescheduleDate, rescheduleTz.trim());
      const updated = await rescheduleClinicAppointment(detailTarget._id, {
        appointmentDate: iso,
        timezone: rescheduleTz.trim(),
        reason: reasonDraft.trim() || 'Rescheduled by clinic',
      });
      setDetailTarget(updated.appointment);
      setRescheduleDate('');
      await loadData();
    } catch (err) {
      setActionError(getApiErrorMessage(err, 'The appointment could not be moved. Please try again.'));
    } finally {
      setActionLoading(false);
      setPendingAction(null);
    }
  };

  const filtered = Boolean(statusFilter || doctorFilter);
  const detail = detailTarget;
  const detailPatient = detail ? getPatientInfo(detail.patientId) : null;
  const detailOpen = detail ? OPEN_STATUSES.includes(detail.status) : false;
  const canReview = detail ? ['REQUESTED', 'RESCHEDULED'].includes(detail.status) : false;
  const canConfirm = detail ? ['REQUESTED', 'PENDING', 'RESCHEDULED'].includes(detail.status) : false;
  const canDecline = detail ? ['REQUESTED', 'PENDING'].includes(detail.status) : false;
  const canClose = detail ? ['CONFIRMED', 'RESCHEDULED'].includes(detail.status) : false;

  return (
    <div>
      <PageHeader
        eyebrow="The register"
        title="Appointments"
        lede="Every visit asked for or booked at this clinic. Open one to confirm it, move it, or note what happened."
        actions={
          doctors.length > 1 && (
            <Select
              aria-label="Show appointments for"
              value={doctorFilter}
              onChange={(e) => {
                setDoctorFilter(e.target.value);
                setPage(1);
              }}
              className="w-auto"
            >
              <option value="">All doctors</option>
              {doctors.map((d) => (
                <option key={d._id} value={d._id}>
                  {d.name}
                </option>
              ))}
            </Select>
          )
        }
      />

      <div className="-mx-1 overflow-x-auto px-1 pt-1">
        <div className="min-w-max">
          <Tabs
            value={statusFilter}
            onChange={(value) => {
              setStatusFilter(value);
              setPage(1);
            }}
            options={STATUS_TABS}
          />
        </div>
      </div>

      <div className="mt-5 space-y-5">
        {error && <ErrorBanner message={error} onRetry={() => void loadData()} />}

        {!loaded ? (
          loading && <Spinner label="Opening the register" />
        ) : items.length === 0 ? (
          <EmptyState
            title={filtered ? 'Nothing to show' : 'The register is empty'}
            description={
              filtered
                ? `No appointment${doctorFilter ? ` with ${doctors.find((d) => d._id === doctorFilter)?.name ?? 'this doctor'}` : ''}${
                    statusFilter ? ` is marked “${getAppointmentStatusLabel(statusFilter).toLowerCase()}”` : ' yet'
                  }.`
                : 'When a patient books a visit, by calling CareLoop or picking a time themselves, it is entered here for you to confirm.'
            }
            action={
              filtered ? (
                <Button
                  onClick={() => {
                    setStatusFilter('');
                    setDoctorFilter('');
                    setPage(1);
                  }}
                >
                  Show every appointment
                </Button>
              ) : undefined
            }
          />
        ) : (
          <Sheet flush className={`transition-opacity ${loading ? 'opacity-60' : ''}`}>
            <div className="overflow-x-auto">
              <table className="ledger">
                <thead>
                  <tr>
                    <th>When</th>
                    <th>Patient</th>
                    <th>Doctor</th>
                    <th>Service</th>
                    <th>Status</th>
                    <th aria-label="Actions" />
                  </tr>
                </thead>
                <tbody>
                  {items.map((appt) => {
                    const patient = getPatientInfo(appt.patientId);
                    const day = formatDay(appt.appointmentDate, appt.timezone);
                    const relative = formatRelativeDay(appt.appointmentDate, appt.timezone);
                    const waiting = appt.status === 'REQUESTED' || appt.status === 'PENDING';
                    return (
                      <tr key={appt._id}>
                        <td className="num whitespace-nowrap">
                          <p className="text-ink">{day}</p>
                          <p className="text-[0.9rem] text-ink-2">
                            {formatClock(appt.appointmentDate, appt.timezone)}
                            {relative !== day && <span className="label ml-2 font-sans">{relative}</span>}
                          </p>
                        </td>
                        <td className="whitespace-nowrap">
                          <PatientName id={patient.id} name={patient.name} />
                          <p className={`text-sm text-ink-3 ${patient.phone ? 'num' : ''}`}>
                            {patient.phone || patient.email}
                          </p>
                        </td>
                        <td className="whitespace-nowrap">
                          {appt.doctorId?.name ?? '—'}
                          {appt.doctorId?.specialty && (
                            <p className="text-sm text-ink-3">{appt.doctorId.specialty}</p>
                          )}
                        </td>
                        <td>
                          <p className="whitespace-nowrap">
                            {appt.serviceId?.name ?? '—'}
                            <span className="num ml-2 text-sm text-ink-3">{appt.durationMinutes} min</span>
                          </p>
                          {appt.reason && (
                            <p className="max-w-xs truncate text-sm text-ink-3" title={appt.reason}>
                              “{appt.reason}”
                            </p>
                          )}
                        </td>
                        <td>
                          <StatusPill
                            label={getAppointmentStatusLabel(appt.status)}
                            tone={getAppointmentStatusTone(appt.status)}
                          />
                        </td>
                        <td className="text-right">
                          <Button
                            small
                            variant={waiting ? 'line' : 'quiet'}
                            loading={openingId === appt._id}
                            disabled={openingId !== null}
                            onClick={() => void openDetail(appt)}
                          >
                            {waiting ? 'Review' : 'Open'}
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <Pagination pagination={pagination} onPageChange={setPage} />
          </Sheet>
        )}
      </div>

      <Modal
        open={Boolean(detail)}
        title="Appointment"
        onClose={() => setDetailTarget(null)}
        maxWidthClass="max-w-2xl"
      >
        {detail && detailPatient && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
              <div>
                <p className="title text-[1.45rem] text-ink">
                  {formatLongDay(detail.appointmentDate, detail.timezone)}
                  {yearUnlessThisYear(detail.appointmentDate, detail.timezone)}
                </p>
                <p className="num mt-1 text-ink-2">
                  {formatClock(detail.appointmentDate, detail.timezone)} –{' '}
                  {formatClock(detail.endDate, detail.timezone)}
                </p>
                <p className="mt-0.5 text-sm text-ink-3">{zoneName(detail.timezone)}</p>
              </div>
              <div className="flex flex-col items-end gap-2 pr-1 pt-1">
                <Stamp
                  key={detail.status}
                  tone={STAMP_TONE[getAppointmentStatusTone(detail.status)]}
                  large
                  className="animate-stamp"
                >
                  {getAppointmentStatusLabel(detail.status)}
                </Stamp>
                {['PENDING_PROVIDER', 'PROVIDER_CONFIRMED', 'FAILED'].includes(detail.confirmationStatus) && (
                  <span className="text-sm text-ink-3">
                    {detail.confirmationStatus === 'FAILED'
                      ? 'Confirmation failed'
                      : getConfirmationLabel(detail.confirmationStatus)}
                  </span>
                )}
              </div>
            </div>

            <dl className="grid gap-x-6 gap-y-4 border-y border-rule py-4 sm:grid-cols-3">
              <div className="min-w-0">
                <dt className="label mb-1">Patient</dt>
                <dd>
                  <PatientName id={detailPatient.id} name={detailPatient.name} />
                  {detailPatient.phone && <p className="num text-sm text-ink-2">{detailPatient.phone}</p>}
                  {detailPatient.email && <p className="break-words text-sm text-ink-3">{detailPatient.email}</p>}
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="label mb-1">Doctor</dt>
                <dd>
                  <p className="text-ink">{detail.doctorId?.name ?? '—'}</p>
                  {detail.doctorId?.specialty && <p className="text-sm text-ink-3">{detail.doctorId.specialty}</p>}
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="label mb-1">Service</dt>
                <dd>
                  <p className="text-ink">{detail.serviceId?.name ?? '—'}</p>
                  <p className="num text-sm text-ink-3">{detail.durationMinutes} min</p>
                </dd>
              </div>
              <div className="sm:col-span-3">
                <dt className="label mb-1">Why they are coming</dt>
                <dd className={detail.reason ? 'text-ink' : 'text-ink-3'}>
                  {detail.reason ? `“${detail.reason}”` : 'The patient did not give a reason.'}
                </dd>
              </div>
              <div className="sm:col-span-3">
                <dt className="label mb-1">Calls and messages</dt>
                <dd>
                  <ConsentSummary consents={detailConsents} />
                </dd>
              </div>
            </dl>

            {detailOpen ? (
              <>
                <div className="space-y-4">
                  <Field
                    label="Before the visit"
                    hint="CareLoop reads this to the patient. It is saved with the next step you take below."
                  >
                    <Textarea
                      rows={3}
                      maxLength={2000}
                      value={prepDraft}
                      onChange={(e) => setPrepDraft(e.target.value)}
                    />
                  </Field>
                  <Field
                    label="Note"
                    hint="Kept with the appointment, for example why it was declined or moved."
                  >
                    <Input maxLength={500} value={reasonDraft} onChange={(e) => setReasonDraft(e.target.value)} />
                  </Field>
                </div>

                {actionError && <ErrorBanner message={actionError} />}

                <div className="flex flex-wrap items-center gap-2">
                  {canConfirm && (
                    <Button
                      variant="primary"
                      loading={pendingAction === 'CONFIRMED'}
                      disabled={actionLoading}
                      onClick={() => void applyStatus('CONFIRMED')}
                    >
                      Confirm
                    </Button>
                  )}
                  {canClose && (
                    <>
                      <Button
                        variant={canConfirm ? 'line' : 'primary'}
                        loading={pendingAction === 'COMPLETED'}
                        disabled={actionLoading}
                        onClick={() => void applyStatus('COMPLETED')}
                      >
                        Mark as seen
                      </Button>
                      <Button
                        loading={pendingAction === 'NO_SHOW'}
                        disabled={actionLoading}
                        onClick={() => void applyStatus('NO_SHOW')}
                      >
                        No-show
                      </Button>
                    </>
                  )}
                  {canReview && (
                    <Button
                      loading={pendingAction === 'PENDING'}
                      disabled={actionLoading}
                      onClick={() => void applyStatus('PENDING')}
                    >
                      Put under review
                    </Button>
                  )}
                  <span className="hidden flex-1 sm:block" />
                  {canDecline && (
                    <Button
                      variant="danger"
                      loading={pendingAction === 'REJECTED'}
                      disabled={actionLoading}
                      onClick={() => void applyStatus('REJECTED')}
                    >
                      Decline
                    </Button>
                  )}
                  <Button
                    variant={canDecline ? 'quiet' : 'danger'}
                    loading={pendingAction === 'CANCELLED'}
                    disabled={actionLoading}
                    onClick={() => void applyStatus('CANCELLED')}
                  >
                    Cancel visit
                  </Button>
                </div>

                <div className="border-t border-rule pt-5">
                  <h3 className="title text-[1.2rem] text-ink">Move to another time</h3>
                  <p className="mt-0.5 text-sm text-ink-3">
                    The new time has to fall inside {detail.doctorId?.name ?? 'the doctor'}’s consulting hours.
                  </p>
                  <div className="mt-3 grid items-end gap-3 sm:grid-cols-[1fr_11rem_auto]">
                    <Field label="New day and time">
                      <Input
                        type="datetime-local"
                        value={rescheduleDate}
                        onChange={(e) => setRescheduleDate(e.target.value)}
                      />
                    </Field>
                    <Field label="Time zone">
                      <Input
                        value={rescheduleTz}
                        onChange={(e) => setRescheduleTz(e.target.value)}
                        placeholder="Asia/Kolkata"
                      />
                    </Field>
                    <Button
                      variant="ink"
                      loading={pendingAction === 'MOVE'}
                      disabled={!rescheduleDate || actionLoading}
                      onClick={() => void handleReschedule()}
                    >
                      Move visit
                    </Button>
                  </div>
                </div>
              </>
            ) : (
              <div className="space-y-4">
                <div>
                  <p className="label mb-1">Before the visit</p>
                  {detail.preparationInstructions ? (
                    <p className="doctor-words">{detail.preparationInstructions}</p>
                  ) : (
                    <p className="text-ink-3">No preparation was asked for.</p>
                  )}
                </div>
                {detail.statusReason && (
                  <div>
                    <p className="label mb-1">Note</p>
                    <p className="text-ink-2">{detail.statusReason}</p>
                  </div>
                )}
                <p className="text-sm text-ink-3">This entry is closed, so it can no longer be changed.</p>
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
