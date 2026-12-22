import { ArrowRight, CalendarClock, CalendarPlus, Shield } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { EmptyState } from '../components/EmptyState';
import { ErrorBanner } from '../components/ErrorBanner';
import {
  getAppointmentStatusTone,
  getConfirmationLabel,
  StatusPill,
} from '../components/StatusPill';
import { getApiErrorMessage } from '../services/api';
import { fetchPatientOverview, type PatientDashboardData } from '../services/patient.service';
import { VoiceAssistantCard } from './VoiceAssistantCard';

export function PatientHome() {
  const [data, setData] = useState<PatientDashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await fetchPatientOverview());
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to load your patient overview.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Welcome{data?.patient.userId.name ? `, ${data.patient.userId.name}` : ''}
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Manage your appointments, preparation instructions, and communication preferences.
          </p>
        </div>
        <Link
          to="/patient/book"
          className="inline-flex items-center justify-center gap-2 rounded-lg bg-teal-700 px-4 py-2 text-sm font-medium text-white hover:bg-teal-800"
        >
          <CalendarPlus className="h-4 w-4" />
          Request Appointment
        </Link>
      </div>

      {error && <ErrorBanner message={error} onRetry={loadData} />}

      <VoiceAssistantCard onWorkflowUpdate={() => void loadData()} />

      {loading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-24 animate-pulse rounded-xl border border-slate-200 bg-white" />
          ))}
        </div>
      ) : (
        data && (
          <>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-xl border border-slate-200 bg-white p-5">
                <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
                  Upcoming
                </p>
                <p className="mt-2 text-3xl font-semibold text-slate-900">
                  {data.stats.upcomingCount}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-5">
                <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
                  Pending Requests
                </p>
                <p className="mt-2 text-3xl font-semibold text-slate-900">
                  {data.stats.pendingRequests}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-5">
                <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
                  Confirmed Upcoming
                </p>
                <p className="mt-2 text-3xl font-semibold text-slate-900">
                  {data.stats.confirmedUpcoming}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-5">
                <div className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-slate-500">
                  <Shield className="h-3.5 w-3.5 text-teal-700" />
                  Granted Consents
                </div>
                <p className="mt-2 text-3xl font-semibold text-slate-900">
                  {data.stats.grantedConsents}
                </p>
              </div>
            </div>

            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold text-slate-900">Upcoming Appointments</h2>
                <Link
                  to="/patient/appointments"
                  className="inline-flex items-center gap-1 text-sm font-medium text-teal-700 hover:underline"
                >
                  View all <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>
              {data.upcomingAppointments.length === 0 ? (
                <EmptyState
                  title="No upcoming appointments"
                  description="Request an appointment with a verified clinic when you are ready."
                  action={
                    <Link
                      to="/patient/book"
                      className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-3.5 py-2 text-sm font-medium text-white hover:bg-teal-800"
                    >
                      <CalendarPlus className="h-4 w-4" />
                      Request Appointment
                    </Link>
                  }
                />
              ) : (
                <div className="divide-y divide-slate-200 overflow-hidden rounded-xl border border-slate-200 bg-white">
                  {data.upcomingAppointments.map((appt) => (
                    <div
                      key={appt._id}
                      className="flex flex-col justify-between gap-3 p-5 sm:flex-row sm:items-center"
                    >
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-slate-900">
                            {appt.serviceId?.name ?? 'Service'}
                          </span>
                          <StatusPill
                            label={appt.status}
                            tone={getAppointmentStatusTone(appt.status)}
                          />
                          <StatusPill
                            label={getConfirmationLabel(appt.confirmationStatus)}
                            tone={
                              appt.confirmationStatus === 'PROVIDER_CONFIRMED'
                                ? 'ok'
                                : appt.confirmationStatus === 'CLINIC_CONFIRMED'
                                  ? 'info'
                                  : 'neutral'
                            }
                          />
                        </div>
                        <p className="text-sm text-slate-600">
                          {appt.clinicId?.name} &middot; {appt.doctorId?.name} (
                          {appt.doctorId?.specialty})
                        </p>
                        <p className="flex items-center gap-1.5 text-xs text-slate-500">
                          <CalendarClock className="h-3.5 w-3.5" />
                          {new Date(appt.appointmentDate).toLocaleString()} ({appt.timezone})
                        </p>
                      </div>
                      <Link
                        to="/patient/appointments"
                        className="shrink-0 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                      >
                        Manage
                      </Link>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="space-y-3">
              <h2 className="text-base font-semibold text-slate-900">Recent Activity</h2>
              {data.recentAppointments.length === 0 ? (
                <p className="rounded-xl border border-slate-200 bg-white px-5 py-6 text-sm text-slate-500">
                  No appointment activity recorded yet.
                </p>
              ) : (
                <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
                  <ul className="divide-y divide-slate-100 text-sm">
                    {data.recentAppointments.map((item) => (
                      <li
                        key={item._id}
                        className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5"
                      >
                        <div>
                          <span className="font-medium text-slate-900">
                            {item.serviceId?.name}
                          </span>{' '}
                          <span className="text-slate-500">at {item.clinicId?.name}</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <StatusPill
                            label={item.status}
                            tone={getAppointmentStatusTone(item.status)}
                          />
                          <span className="text-xs text-slate-500">
                            {new Date(item.updatedAt).toLocaleDateString()}
                          </span>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </section>
          </>
        )
      )}
    </div>
  );
}
