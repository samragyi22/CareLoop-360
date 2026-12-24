import { Phone, Plus } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { CareAnalyticsPanel } from '../components/CareAnalyticsPanel';
import { ErrorBanner } from '../components/ErrorBanner';
import { getAppointmentStatusLabel, getAppointmentStatusTone, StatusPill } from '../components/StatusPill';
import { Button, Input, PageHeader, Sheet, Spinner, Stamp, Tally } from '../components/ui';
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
    <Link to={`/clinic/patients/${id}`} className="font-semibold text-ink hover:text-leaf hover:underline">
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
      <table className="ledger margin-rule" style={{ ['--margin' as string]: '6.4rem' }}>
        <tbody>
          {appointments.map((a) => {
            const patient = patientOf(a);
            return (
              <tr key={a._id}>
                <td className="num w-[6.4rem] whitespace-nowrap !pr-2 text-ink">
                  {formatClock(a.appointmentDate, a.timezone)}
                </td>
                <td className="!pl-5">
                  <PatientLink id={patient.id} name={patient.name} />
                  {a.reason && <p className="text-sm text-ink-3">{a.reason}</p>}
                </td>
                <td className="text-ink-2">
                  {a.serviceId?.name}
                  <p className="text-sm text-ink-3">{a.doctorId?.name}</p>
                </td>
                <td className="text-right">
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

      <div className="grid grid-cols-2 gap-x-6 gap-y-6 md:grid-cols-5">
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
      </div>

      <div className="grid gap-8 xl:grid-cols-[1.45fr_1fr]">
        <div className="min-w-0 space-y-8">
          <Sheet
            title="Today’s sheet"
            action={
              <Link to="/clinic/appointments" className="link">
                Full register
              </Link>
            }
            flush
          >
            <DaySheet appointments={today} empty="Nobody is booked for today." />
          </Sheet>

          <Sheet title="Coming up" flush>
            {later.length === 0 ? (
              <p className="px-5 py-6 text-ink-3">Nothing else is booked yet.</p>
            ) : (
              <ul className="divide-y divide-rule">
                {later.map((a) => {
                  const patient = patientOf(a);
                  return (
                    <li key={a._id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-5 py-3">
                      <span className="num basis-full whitespace-nowrap text-sm text-ink-2 sm:w-[11.5rem] sm:basis-auto">
                        {formatRelativeDay(a.appointmentDate, a.timezone)}, {formatClock(a.appointmentDate, a.timezone)}
                      </span>
                      <span className="min-w-0 flex-1">
                        <PatientLink id={patient.id} name={patient.name} />
                        <span className="text-ink-3"> · {a.serviceId?.name} · {a.doctorId?.name}</span>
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
        </div>

        <div className="min-w-0 space-y-8">
          <Sheet
            title="Waiting for a person"
            action={
              <Link to="/clinic/queue" className="link">
                Open the queue
              </Link>
            }
            flush
          >
            {care.queue.length === 0 ? (
              <p className="px-5 py-6 text-ink-3">No patient is waiting on an answer.</p>
            ) : (
              <ul className="divide-y divide-rule">
                {care.queue.map((item) => (
                  <li key={item._id} className="px-5 py-3.5">
                    <div className="flex items-center justify-between gap-3">
                      <span className="flex items-center gap-2">
                        {URGENCY[item.urgency].rank <= 1 && (
                          <Stamp tone={URGENCY[item.urgency].tone}>{URGENCY[item.urgency].label}</Stamp>
                        )}
                        <span className="label">{CATEGORY_LABEL[item.reasonCategory]}</span>
                      </span>
                      <span className="text-xs text-ink-3">{formatAgo(item.createdAt)}</span>
                    </div>
                    <p className="mt-1.5">
                      <PatientLink id={item.patientId?._id} name={item.patientId?.userId.name ?? 'Patient'} />
                    </p>
                    <p className="line-clamp-2 text-ink-2">“{item.patientQuestion || item.summary}”</p>
                  </li>
                ))}
              </ul>
            )}
          </Sheet>

          {care.healthUpdates.length > 0 && (
            <Sheet title="Patients reported" note="In their own words, taken down by CareLoop" flush>
              <ul className="divide-y divide-rule">
                {care.healthUpdates.map((u) => (
                  <li key={u._id} className="px-5 py-3.5">
                    <div className="flex items-center justify-between gap-3">
                      <PatientLink id={u.patientId?._id} name={u.patientId?.userId.name ?? 'Patient'} />
                      <span className="text-xs text-ink-3">{formatAgo(u.createdAt)}</span>
                    </div>
                    <p className="mt-1 text-ink-2">{u.summary}</p>
                    <div className="mt-2 flex items-center justify-between gap-3">
                      {u.flagged ? <Stamp tone="alert">Urgent wording</Stamp> : <span />}
                      <Button small variant="quiet" onClick={() => void markRead(u._id)}>
                        Mark as read
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            </Sheet>
          )}

          <Sheet title="To do" flush>
            <ul className="divide-y divide-rule">
              {tasks.map((task) => (
                <li key={task._id} className="flex items-start gap-3 px-5 py-3">
                  <input
                    type="checkbox"
                    aria-label={`Mark “${task.title}” as done`}
                    onChange={() => void finishTask(task._id)}
                    className="mt-1.5 h-4 w-4 accent-leaf"
                  />
                  <div className="min-w-0">
                    <p className="text-ink">{task.title}</p>
                    {(task.note || task.dueAt) && (
                      <p className="text-sm text-ink-3">
                        {task.dueAt && `Due ${formatRelativeDay(task.dueAt).toLowerCase()}, ${formatClock(task.dueAt)}`}
                        {task.dueAt && task.note ? ' · ' : ''}
                        {task.note}
                      </p>
                    )}
                  </div>
                </li>
              ))}
            </ul>
            <form onSubmit={addTask} className="flex gap-2 border-t border-rule px-5 py-3">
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
