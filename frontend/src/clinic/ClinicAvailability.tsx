import { Plus, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ConfirmModal } from '../components/ConfirmModal';
import { EmptyState } from '../components/EmptyState';
import { ErrorBanner } from '../components/ErrorBanner';
import { Modal } from '../components/Modal';
import { Button, Field, Input, PageHeader, Select, Sheet, Spinner, Stamp } from '../components/ui';
import { getApiErrorMessage } from '../services/api';
import {
  createAvailability,
  deleteAvailability,
  fetchClinicAvailability,
  fetchClinicDoctors,
  updateAvailability,
} from '../services/clinic.service';
import { DAY_LABELS, type AvailabilityRecord, type DoctorRecord } from '../services/types';
import { getBrowserTimeZone } from '../utils/timezone';

// A clinic week starts on Monday; the stored days start on Sunday.
const WEEK = [1, 2, 3, 4, 5, 6, 0];

// "09:30" as it is written on the board at the door: "9:30 am".
function formatTime(value: string): string {
  const [hours, minutes] = value.split(':').map(Number);
  if (Number.isNaN(hours) || Number.isNaN(minutes)) return value;
  return `${hours % 12 || 12}:${String(minutes).padStart(2, '0')} ${hours < 12 ? 'am' : 'pm'}`;
}

function formatRange(session: Pick<AvailabilityRecord, 'startTime' | 'endTime'>): string {
  return `${formatTime(session.startTime)} – ${formatTime(session.endTime)}`;
}

// "Asia/Kolkata" as people say it: "India Standard Time", or "IST" where space is short.
function zoneName(timeZone: string, style: 'long' | 'short' = 'long'): string {
  try {
    const parts = new Intl.DateTimeFormat('en-IN', { timeZone, timeZoneName: style }).formatToParts(new Date());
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

const KNOWN_ZONES: string[] = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : [];

function doctorIdOf(session: AvailabilityRecord): string {
  return typeof session.doctorId === 'object' ? session.doctorId._id : session.doctorId;
}

interface DoctorWeek {
  id: string;
  doctor: Pick<DoctorRecord, 'name' | 'specialty' | 'active'> | null;
  sessions: AvailabilityRecord[];
}

function SessionChip({
  session,
  showInterval,
  showZone,
  onEdit,
  onRemove,
}: {
  session: AvailabilityRecord;
  showInterval: boolean;
  showZone: boolean;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const range = formatRange(session);
  const day = DAY_LABELS[session.dayOfWeek];
  return (
    <li
      className={`inline-flex items-stretch rounded-[3px] border bg-sheet ${
        session.active ? 'border-rule-2' : 'border-dashed border-rule-2'
      }`}
    >
      <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 py-1.5 pl-2.5 pr-2">
        <span className={`num whitespace-nowrap text-[0.9rem] ${session.active ? 'text-ink' : 'text-ink-3 line-through'}`}>
          {range}
        </span>
        {showInterval && (
          <span className="whitespace-nowrap text-xs text-ink-3">every {session.slotDurationMinutes} min</span>
        )}
        {showZone && <span className="label">{zoneName(session.timezone, 'short')}</span>}
        {!session.active && <Stamp tone="mute">Paused</Stamp>}
      </span>
      <span className="flex items-center border-l border-rule">
        <button
          type="button"
          onClick={onEdit}
          aria-label={`Edit ${day} ${range}`}
          className="h-full px-2 text-[0.84rem] font-medium text-ink-2 hover:bg-well hover:text-ink"
        >
          Edit
        </button>
        <button
          type="button"
          onClick={onRemove}
          aria-label={`Remove ${day} ${range}`}
          title="Remove"
          className="h-full border-l border-rule px-1.5 text-ink-3 hover:bg-signal-wash hover:text-signal-deep"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </span>
    </li>
  );
}

export function ClinicAvailability() {
  const [doctors, setDoctors] = useState<DoctorRecord[]>([]);
  const [doctorFilter, setDoctorFilter] = useState('');
  const [items, setItems] = useState<AvailabilityRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<AvailabilityRecord | null>(null);
  const [doctorId, setDoctorId] = useState('');
  const [dayOfWeek, setDayOfWeek] = useState(1);
  const [startTime, setStartTime] = useState('09:00');
  const [endTime, setEndTime] = useState('17:00');
  const [slotDurationMinutes, setSlotDurationMinutes] = useState(30);
  const [timezone, setTimezone] = useState(getBrowserTimeZone);
  const [saving, setSaving] = useState(false);
  // Shown inside the form, so a failed save is not hidden behind it.
  const [formError, setFormError] = useState<string | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<AvailabilityRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [docRes, availList] = await Promise.all([
        fetchClinicDoctors(1),
        fetchClinicAvailability(doctorFilter || undefined),
      ]);
      setDoctors(docRes.items);
      setItems(availList);
      setDoctorId((current) => current || docRes.items[0]?._id || '');
      setLoaded(true);
    } catch (err) {
      setError(getApiErrorMessage(err, 'We could not load the consulting hours. Please try again.'));
    } finally {
      setLoading(false);
    }
  }, [doctorFilter]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const doctorName = (id: string) => doctors.find((d) => d._id === id)?.name ?? 'this doctor';

  const openCreate = (forDoctor?: string, forDay?: number) => {
    setEditing(null);
    const target = forDoctor ?? (doctorFilter || doctorId || doctors[0]?._id || '');
    setDoctorId(target);
    if (forDay !== undefined) setDayOfWeek(forDay);
    // Carry the clinic's own time zone over from hours that already exist.
    const sibling = items.find((s) => doctorIdOf(s) === target) ?? items[0];
    if (sibling) setTimezone(sibling.timezone);
    setFormError(null);
    setModalOpen(true);
  };

  const openEdit = (session: AvailabilityRecord) => {
    setEditing(session);
    setDoctorId(doctorIdOf(session));
    setDayOfWeek(session.dayOfWeek);
    setStartTime(session.startTime);
    setEndTime(session.endTime);
    setSlotDurationMinutes(session.slotDurationMinutes);
    setTimezone(session.timezone);
    setFormError(null);
    setModalOpen(true);
  };

  const timesInOrder = endTime > startTime;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!timesInOrder) return;
    if (!isKnownZone(timezone.trim())) {
      setFormError('We do not recognise that time zone. Write it like Asia/Kolkata.');
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      if (editing) {
        await updateAvailability(editing._id, {
          dayOfWeek: Number(dayOfWeek),
          startTime,
          endTime,
          slotDurationMinutes: Number(slotDurationMinutes),
          timezone: timezone.trim(),
        });
      } else {
        await createAvailability({
          doctorId,
          dayOfWeek: Number(dayOfWeek),
          startTime,
          endTime,
          slotDurationMinutes: Number(slotDurationMinutes),
          timezone: timezone.trim(),
          active: true,
        });
      }
      setModalOpen(false);
      await loadData();
    } catch (err) {
      const message = getApiErrorMessage(err, 'Those hours did not save. Please try again.');
      const clash = message.match(/overlaps with existing window (\d\d:\d\d)\D+(\d\d:\d\d)/);
      setFormError(
        clash
          ? `These hours overlap ${formatTime(clash[1])} – ${formatTime(clash[2])}, which ${doctorName(doctorId)} already has on ${DAY_LABELS[Number(dayOfWeek)]}.`
          : message
      );
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (rec: AvailabilityRecord) => {
    setError(null);
    try {
      await updateAvailability(rec._id, { active: !rec.active });
      await loadData();
    } catch (err) {
      setError(
        getApiErrorMessage(err, rec.active ? 'We could not pause those hours.' : 'We could not resume those hours.')
      );
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setError(null);
    try {
      await deleteAvailability(deleteTarget._id);
      setDeleteTarget(null);
      await loadData();
    } catch (err) {
      setDeleteTarget(null);
      setError(getApiErrorMessage(err, 'We could not remove those hours. Please try again.'));
    } finally {
      setDeleting(false);
    }
  };

  // One week per doctor: everyone on the doctors list, then anyone else who still has hours.
  const weeks = useMemo<DoctorWeek[]>(() => {
    const byDoctor = new Map<string, DoctorWeek>();
    for (const doctor of doctors) {
      if (doctorFilter && doctor._id !== doctorFilter) continue;
      byDoctor.set(doctor._id, { id: doctor._id, doctor, sessions: [] });
    }
    for (const session of items) {
      const id = doctorIdOf(session);
      if (doctorFilter && id !== doctorFilter) continue;
      let week = byDoctor.get(id);
      if (!week) {
        week = { id, doctor: typeof session.doctorId === 'object' ? session.doctorId : null, sessions: [] };
        byDoctor.set(id, week);
      }
      week.sessions.push(session);
    }
    return [...byDoctor.values()];
  }, [doctors, doctorFilter, items]);

  const zones = [...new Set(items.map((s) => s.timezone))];
  const mixedZones = zones.length > 1;

  return (
    <div>
      <PageHeader
        eyebrow="Clinic set-up"
        title="Consulting hours"
        lede="The hours each doctor sees patients. CareLoop only offers times inside these hours."
        actions={
          <>
            {doctors.length > 1 && (
              <Select
                aria-label="Show hours for"
                value={doctorFilter}
                onChange={(e) => setDoctorFilter(e.target.value)}
                className="w-auto"
              >
                <option value="">All doctors</option>
                {doctors.map((d) => (
                  <option key={d._id} value={d._id}>
                    {d.name}
                  </option>
                ))}
              </Select>
            )}
            <Button
              variant="primary"
              icon={<Plus className="h-4 w-4" aria-hidden="true" />}
              disabled={doctors.length === 0}
              onClick={() => openCreate()}
            >
              Add hours
            </Button>
          </>
        }
      />

      <div className="space-y-5">
        {error && <ErrorBanner message={error} onRetry={loadData} />}

        {!loaded ? (
          loading && <Spinner label="Opening the timetable" />
        ) : weeks.length === 0 ? (
          <EmptyState
            title="Add a doctor first"
            description="Consulting hours belong to a doctor. Once a doctor is on the list, you can set the days and times they see patients."
            action={
              <Link to="/clinic/doctors" className="btn btn-primary">
                Go to doctors
              </Link>
            }
          />
        ) : (
          <div className={`space-y-5 transition-opacity ${loading ? 'opacity-60' : ''}`}>
            {zones.length === 1 && (
              <p className="text-sm text-ink-3">All times are {zoneName(zones[0])}.</p>
            )}

            {weeks.map((week) => {
              const name = week.doctor?.name ?? 'Doctor';
              const intervals = [...new Set(week.sessions.map((s) => s.slotDurationMinutes))];
              const sameInterval = intervals.length === 1;
              const note = [
                week.doctor?.specialty,
                sameInterval ? `an appointment every ${intervals[0]} min` : null,
              ]
                .filter(Boolean)
                .join(' · ');

              return (
                <Sheet
                  key={week.id}
                  flush
                  title={
                    <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                      {name}
                      {week.doctor && !week.doctor.active && (
                        <Stamp tone="mute" className="font-sans">
                          Bookings closed
                        </Stamp>
                      )}
                    </span>
                  }
                  note={note || undefined}
                  action={
                    <Button small onClick={() => openCreate(week.id)}>
                      Add hours
                    </Button>
                  }
                >
                  {week.sessions.length === 0 ? (
                    <p className="px-5 py-5 text-ink-3">
                      No consulting hours yet, so patients cannot book with {name}.
                    </p>
                  ) : (
                    <dl>
                      {WEEK.map((day) => {
                        const sessions = week.sessions.filter((s) => s.dayOfWeek === day);
                        return (
                          <div
                            key={day}
                            className="grid gap-x-4 gap-y-1.5 border-b border-rule px-5 py-2.5 last:border-b-0 sm:grid-cols-[6.5rem_1fr]"
                          >
                            <dt className="label sm:pt-[0.6rem]">{DAY_LABELS[day]}</dt>
                            <dd className="min-w-0">
                              {sessions.length === 0 ? (
                                <p className="py-1 text-ink-3 sm:py-[0.3rem]">
                                  Not in.{' '}
                                  <button
                                    type="button"
                                    className="link text-sm"
                                    onClick={() => openCreate(week.id, day)}
                                  >
                                    Add hours
                                  </button>
                                </p>
                              ) : (
                                <ul className="flex flex-wrap gap-2">
                                  {sessions.map((session) => (
                                    <SessionChip
                                      key={session._id}
                                      session={session}
                                      showInterval={!sameInterval}
                                      showZone={mixedZones}
                                      onEdit={() => openEdit(session)}
                                      onRemove={() => setDeleteTarget(session)}
                                    />
                                  ))}
                                </ul>
                              )}
                            </dd>
                          </div>
                        );
                      })}
                    </dl>
                  )}
                </Sheet>
              );
            })}
          </div>
        )}
      </div>

      <Modal
        open={modalOpen}
        title={editing ? 'Change consulting hours' : 'Add consulting hours'}
        onClose={() => setModalOpen(false)}
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          {formError && <ErrorBanner message={formError} />}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Doctor">
              <Select required disabled={Boolean(editing)} value={doctorId} onChange={(e) => setDoctorId(e.target.value)}>
                {editing && !doctors.some((d) => d._id === doctorId) && (
                  <option value={doctorId}>
                    {typeof editing.doctorId === 'object' ? editing.doctorId.name : 'Doctor'}
                  </option>
                )}
                {doctors.map((d) => (
                  <option key={d._id} value={d._id}>
                    {d.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Day">
              <Select value={dayOfWeek} onChange={(e) => setDayOfWeek(Number(e.target.value))}>
                {WEEK.map((day) => (
                  <option key={day} value={day}>
                    {DAY_LABELS[day]}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="From">
              <Input type="time" required value={startTime} onChange={(e) => setStartTime(e.target.value)} />
            </Field>
            <Field label="Until" error={timesInOrder ? null : 'This has to be later than the start.'}>
              <Input type="time" required value={endTime} onChange={(e) => setEndTime(e.target.value)} />
            </Field>
          </div>
          <Field label="An appointment every" hint="Minutes from the start of one appointment to the start of the next.">
            <Input
              type="number"
              inputMode="numeric"
              required
              min={5}
              max={240}
              value={slotDurationMinutes}
              onChange={(e) => setSlotDurationMinutes(Number(e.target.value))}
            />
          </Field>
          <Field
            label="Time zone"
            hint={
              isKnownZone(timezone.trim())
                ? `${zoneName(timezone.trim())}. The hours above are read in this time zone.`
                : 'Where the clinic is, written like Asia/Kolkata.'
            }
          >
            <Input
              required
              list="consulting-hours-zones"
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
              placeholder="Asia/Kolkata"
            />
          </Field>
          <datalist id="consulting-hours-zones">
            {KNOWN_ZONES.map((zone) => (
              <option key={zone} value={zone} />
            ))}
          </datalist>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
            <div>
              {editing && (
                <Button
                  variant="quiet"
                  disabled={saving}
                  onClick={() => {
                    setModalOpen(false);
                    void toggleActive(editing);
                  }}
                >
                  {editing.active ? 'Pause these hours' : 'Resume these hours'}
                </Button>
              )}
            </div>
            <div className="flex gap-2">
              <Button variant="quiet" onClick={() => setModalOpen(false)} disabled={saving}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" loading={saving} disabled={!timesInOrder}>
                {editing ? 'Save changes' : 'Add hours'}
              </Button>
            </div>
          </div>
        </form>
      </Modal>

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title="Remove these hours?"
        message={
          deleteTarget
            ? `Patients will no longer be offered ${
                typeof deleteTarget.doctorId === 'object' ? deleteTarget.doctorId.name : doctorName(deleteTarget.doctorId)
              } on ${DAY_LABELS[deleteTarget.dayOfWeek]}s, ${formatRange(deleteTarget)}. Visits already booked stay as they are.`
            : ''
        }
        confirmLabel="Remove hours"
        loading={deleting}
        onConfirm={() => void handleDelete()}
        onClose={() => setDeleteTarget(null)}
      />
    </div>
  );
}
