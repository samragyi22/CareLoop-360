import { Phone, Plus } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { CareAnalyticsPanel } from '../components/CareAnalyticsPanel';
import { ErrorBanner } from '../components/ErrorBanner';
import { getAppointmentStatusLabel, getAppointmentStatusTone, StatusPill } from '../components/StatusPill';
import { Button, Input, PageHeader, Sheet, Spinner, Stamp, Tally, TallyRow } from '../components/ui';
import { getApiErrorMessage } from '../services/api';
import {
  createTask,
  fetchCareSummary,
  fetchClinicAnalytics,
  fetchTasks,
  markUpdateReviewed,
  setTaskStatus,
  type CareSummary,
  type TaskRecord,
} from '../services/care.service';
import { fetchClinicOverview, type ClinicDashboardData } from '../services/clinic.service';
import type { AppointmentRecord } from '../services/types';
import { formatAgo, formatClock, formatLongDay, formatRelativeDay } from '../utils/format';
import { CallComposer } from './CallComposer';
import { CATEGORY_LABEL, URGENCY } from './queueLabels';

function patientOf(appointment: AppointmentRecord): { id: string | null; name: string } {
  const p = appointment.patientId;
  if (typeof p === 'string') return { id: p, name: 'Patient' };
  return { id: p?._id ?? null, name: p?.userId?.name ?? 'Patient' };
}

function PatientLink({ id, name }: { id: string | null | undefined; name: string }) {
  return id ? (
    <Link to={`/clinic/patients/${id}`} className="font-semibold text-ink hover:text-brand hover:underline">
      {name}
    </Link>
  ) : (
    <span className="font-semibold text-ink">{name}</span>
  );
}

function DaySheet({ appointments, empty }: { appointments: AppointmentRecord[]; empty: string }) {
  if (appointments.length === 0) return <p className="px-5 py-6 text-ink-3">{empty}</p>;
  return (
    <div className="overflow-x-auto">
      <table className="ledger">
        <tbody>
          {appointments.map((a) => {
            const patient = patientOf(a);
            return (
              <tr key={a._id}>
                <td className="title num w-[6.8rem] whitespace-nowrap text-[1.1rem] text-ink">
                  {formatClock(a.appointmentDate, a.timezone)}
                </td>
                <td>
                  <PatientLink id={patient.id} name={patient.name} />
                  {a.reason && <p className="text-[0.95rem] text-ink-3">{a.reason}</p>}
                  {/* A phone has no room for the next two columns, so they go here. */}
                  <div className="mt-1 space-y-1.5 sm:hidden">
                    <p className="text-[0.95rem] text-ink-2">
                      {a.serviceId?.name} · {a.doctorId?.name}
                    </p>
                    <StatusPill
                      label={getAppointmentStatusLabel(a.status)}
                      tone={getAppointmentStatusTone(a.status)}
                    />
                  </div>
                </td>
                <td className="hidden text-ink-2 sm:table-cell">
                  {a.serviceId?.name}
                  <p className="text-[0.95rem] text-ink-3">{a.doctorId?.name}</p>
                </td>
                <td className="hidden text-right sm:table-cell">
                  <StatusPill
                    label={getAppointmentStatusLabel(a.status)}
                    tone={getAppointmentStatusTone(a.status)}
                  />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function ClinicHome() {
  const [overview, setOverview] = useState<ClinicDashboardData | null>(null);
  const [care, setCare] = useState<CareSummary | null>(null);
  const [tasks, setTasks] = useState<TaskRecord[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [composer, setComposer] = useState(false);
  const [newTask, setNewTask] = useState('');

  const load = useCallback(async () => {
    try {
      const [o, c, t] = await Promise.all([fetchClinicOverview(), fetchCareSummary(), fetchTasks('OPEN')]);
      setOverview(o);
      setCare(c);
      setTasks(t);
      setError(null);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Could not load today’s sheet.'));
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 45_000);
    return () => window.clearInterval(timer);
  }, [load]);

  const addTask = async (event: FormEvent) => {
    event.preventDefault();
    if (newTask.trim().length < 3) return;
    await createTask({ title: newTask.trim() }).catch(() => undefined);
    setNewTask('');
    void load();
  };

  const finishTask = async (id: string) => {
    setTasks((list) => list.filter((t) => t._id !== id));
    await setTaskStatus(id, 'DONE').catch(() => undefined);
  };

  const markRead = async (id: string) => {
    setCare((c) => (c ? { ...c, healthUpdates: c.healthUpdates.filter((u) => u._id !== id) } : c));
    await markUpdateReviewed(id).catch(() => undefined);
    void load();
  };

  if (error && !overview) return <ErrorBanner message={error} onRetry={() => void load()} />;
  if (!overview || !care) return <Spinner label="Opening today’s sheet" />;

  const today = overview.todaysAppointments;
  const todayIds = new Set(today.map((a) => a._id));
  const later = overview.upcomingAppointments.filter((a) => !todayIds.has(a._id)).slice(0, 5);
  const attention = care.counts.missedCalls + care.counts.needsClarification;

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow={formatLongDay(new Date())}
        title={`Today at ${overview.clinic.name}`}
        actions={
          <Button variant="primary" icon={<Phone className="h-4 w-4" />} onClick={() => setComposer(true)}>
            Send a call
          </Button>
        }
      />
      {error && <ErrorBanner message={error} onRetry={() => void load()} />}

      <TallyRow className="grid-cols-2 lg:grid-cols-5 [&>*:last-child]:col-span-2 lg:[&>*:last-child]:col-span-1">
        <Tally label="Visits today" value={today.length} />
        <Tally
          label="Waiting for you to confirm"
          value={overview.counts.pendingRequests}
          note={
            overview.counts.pendingRequests > 0 ? (
              <Link to="/clinic/appointments" className="link">
                Review requests
              </Link>
            ) : undefined
          }
        />
        <Tally
          label="Questions to answer"
          value={care.counts.openQueue}
          tone={care.counts.urgentQueue > 0 ? 'alert' : 'plain'}
          note={care.counts.urgentQueue > 0 ? `${care.counts.urgentQueue} urgent` : undefined}
        />
        <Tally
          label="Calls that need you"
          value={attention}
          tone={attention > 0 ? 'alert' : 'plain'}
          note={`${care.counts.waitingCalls} still ringing or scheduled`}
        />
        <Tally label="Patient updates to read" value={care.counts.unreviewedUpdates} />
      </TallyRow>

      {/* Two columns on a wide screen. On a narrow one the cards run in a single list, in the order
          a front desk needs them. */}
      <div className="grid gap-6 xl:grid-cols-[1.45fr_1fr]">
        <div className="contents min-w-0 xl:block xl:space-y-6">
          <Sheet
            title="Today’s sheet"
            action={
              <Link to="/clinic/appointments" className="link">
                Full register
              </Link>
            }
            flush
            className="order-1"
          >
            <DaySheet appointments={today} empty="Nobody is booked for today." />
          </Sheet>

          <Sheet title="Coming up" flush className="order-2">
            {later.length === 0 ? (
              <p className="px-5 py-6 text-ink-3">Nothing else is booked yet.</p>
            ) : (
              <ul className="divide-y divide-rule">
                {later.map((a) => {
                  const patient = patientOf(a);
                  return (
                    <li key={a._id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-5 py-3.5">
                      <span className="num basis-full whitespace-nowrap leading-snug sm:w-[6.5rem] sm:basis-auto">
                        <span className="block text-[0.95rem] text-ink-3">
                          {formatRelativeDay(a.appointmentDate, a.timezone)}
                        </span>
                        <span className="font-semibold text-ink">{formatClock(a.appointmentDate, a.timezone)}</span>
                      </span>
                      <span className="min-w-0 flex-1 leading-snug">
                        <PatientLink id={patient.id} name={patient.name} />
                        <span className="block text-[0.95rem] text-ink-3">
                          {a.serviceId?.name} · {a.doctorId?.name}
                        </span>
                      </span>
                      <StatusPill
                        label={getAppointmentStatusLabel(a.status)}
                        tone={getAppointmentStatusTone(a.status)}
                      />
                    </li>
                  );
                })}
              </ul>
            )}
          </Sheet>

          {care.healthUpdates.length > 0 && (
            <Sheet
              title="Patients reported"
              note="In their own words, taken down by CareLoop"
              flush
              className="order-4"
            >
              <ul className="divide-y divide-rule">
                {care.healthUpdates.map((u) => (
                  <li key={u._id} className="px-5 py-3.5">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <PatientLink id={u.patientId?._id} name={u.patientId?.userId.name ?? 'Patient'} />
                      <span className="text-sm text-ink-3">{formatAgo(u.createdAt)}</span>
                      {u.flagged && <Stamp tone="alert">Urgent wording</Stamp>}
                      <Button
                        small
                        variant="quiet"
                        className="-mr-2 ml-auto text-brand"
                        onClick={() => void markRead(u._id)}
                      >
                        Mark as read
                      </Button>
                    </div>
                    <p className="bubble bubble-patient mt-1">{u.summary}</p>
                  </li>
                ))}
              </ul>
            </Sheet>
          )}
        </div>

        <div className="contents min-w-0 xl:block xl:space-y-6">
          <Sheet
            title="Waiting for a person"
            action={
              <Link to="/clinic/queue" className="link">
                Open the queue
              </Link>
            }
            flush
            className="order-3"
          >
            {care.queue.length === 0 ? (
              <p className="px-5 py-6 text-ink-3">No patient is waiting on an answer.</p>
            ) : (
              <ul className="divide-y divide-rule">
                {care.queue.map((item) => (
                  <li key={item._id} className="px-5 py-3.5">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <PatientLink id={item.patientId?._id} name={item.patientId?.userId.name ?? 'Patient'} />
                      {URGENCY[item.urgency].rank <= 1 && (
                        <Stamp tone={URGENCY[item.urgency].tone}>{URGENCY[item.urgency].label}</Stamp>
                      )}
                      <span className="ml-auto text-sm text-ink-3">{formatAgo(item.createdAt)}</span>
                    </div>
                    <p className="label">{CATEGORY_LABEL[item.reasonCategory]}</p>
                    <p className="bubble bubble-patient mt-2">
                      <span className="line-clamp-2">{item.patientQuestion || item.summary}</span>
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </Sheet>

          <Sheet title="To do" flush className="order-5">
            <ul className="divide-y divide-rule">
              {tasks.map((task) => (
                <li key={task._id} className="flex items-start gap-3 px-5 py-3">
                  <input
                    type="checkbox"
                    aria-label={`Mark “${task.title}” as done`}
                    onChange={() => void finishTask(task._id)}
                    className="mt-1 h-[1.1rem] w-[1.1rem] accent-brand"
                  />
                  <div className="min-w-0">
                    <p className="text-ink">{task.title}</p>
                    {(task.note || task.dueAt) && (
                      <p className="text-[0.95rem] text-ink-3">
                        {task.dueAt && `Due ${formatRelativeDay(task.dueAt).toLowerCase()}, ${formatClock(task.dueAt)}`}
                        {task.dueAt && task.note ? ' · ' : ''}
                        {task.note}
                      </p>
                    )}
                  </div>
                </li>
              ))}
            </ul>
            <form onSubmit={addTask} className={`flex gap-2 px-5 py-4 ${tasks.length > 0 ? 'border-t border-rule' : ''}`}>
              <Input
                value={newTask}
                onChange={(e) => setNewTask(e.target.value)}
                placeholder="Add something to do"
                aria-label="New task"
                maxLength={160}
              />
              <Button type="submit" icon={<Plus className="h-4 w-4" />} disabled={newTask.trim().length < 3}>
                Add
              </Button>
            </form>
          </Sheet>
        </div>
      </div>

      <CareAnalyticsPanel title="How the loop is closing" load={fetchClinicAnalytics} />

      <CallComposer open={composer} onClose={() => setComposer(false)} onPlaced={() => void load()} />
    </div>
  );
}
