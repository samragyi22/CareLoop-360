import { ArrowRight } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { EmptyState } from '../components/EmptyState';
import { ErrorBanner } from '../components/ErrorBanner';
import {
  getAppointmentStatusTone,
  getVerificationTone,
  StatusPill,
} from '../components/StatusPill';
import { getApiErrorMessage } from '../services/api';
import { fetchClinicOverview, type ClinicDashboardData } from '../services/clinic.service';
import type { PatientProfileRecord } from '../services/types';

function patientName(ref: PatientProfileRecord | string): string {
  return typeof ref === 'object' && ref?.userId?.name ? ref.userId.name : 'Patient';
}

export function ClinicHome() {
  const [overview, setOverview] = useState<ClinicDashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setOverview(await fetchClinicOverview());
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to load clinic overview.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            {overview?.clinic.name ?? 'Clinic Dashboard'}
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Monitor today’s schedule, pending appointment requests, and clinic readiness.
          </p>
        </div>
        {overview && (
          <StatusPill
            label={`Verification: ${overview.clinic.verificationStatus}`}
            tone={getVerificationTone(overview.clinic.verificationStatus)}
          />
        )}
      </div>

      {error && <ErrorBanner message={error} onRetry={loadData} />}

      {loading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-24 animate-pulse rounded-xl border border-slate-200 bg-white" />
          ))}
        </div>
      ) : (
        overview && (
          <>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-xl border border-slate-200 bg-white p-5">
                <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
                  Today’s Appointments
                </p>
                <p className="mt-2 text-3xl font-semibold text-slate-900">
                  {overview.counts.todayCount}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-5">
                <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
                  Pending Requests
                </p>
                <p className="mt-2 text-3xl font-semibold text-amber-700">
                  {overview.counts.pendingRequests}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-5">
                <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
                  Active Doctors
                </p>
                <p className="mt-2 text-3xl font-semibold text-slate-900">
                  {overview.counts.activeDoctors}
                  <span className="ml-1 text-sm font-normal text-slate-400">
                    / {overview.counts.doctors}
                  </span>
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-5">
                <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
                  Active Services
                </p>
                <p className="mt-2 text-3xl font-semibold text-slate-900">
                  {overview.counts.activeServices}
                  <span className="ml-1 text-sm font-normal text-slate-400">
                    / {overview.counts.services}
                  </span>
                </p>
              </div>
            </div>

            <div className="grid gap-6 lg:grid-cols-2">
              <section className="space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-semibold text-slate-900">Today’s Schedule (UTC)</h2>
                  <Link
                    to="/clinic/appointments"
                    className="inline-flex items-center gap-1 text-sm font-medium text-sky-700 hover:underline"
                  >
                    Manage <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
                {overview.todaysAppointments.length === 0 ? (
                  <EmptyState
                    title="No appointments scheduled today"
                    description="Active appointments scheduled for today will appear here."
                  />
                ) : (
                  <div className="divide-y divide-slate-200 overflow-hidden rounded-xl border border-slate-200 bg-white">
                    {overview.todaysAppointments.map((appt) => (
                      <div key={appt._id} className="flex items-center justify-between gap-3 p-4">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold text-slate-900">
                            {patientName(appt.patientId)} — {appt.serviceId?.name}
                          </p>
                          <p className="text-xs text-slate-500">
                            {appt.doctorId?.name} &middot;{' '}
                            {new Date(appt.appointmentDate).toLocaleTimeString()} ({appt.timezone})
                          </p>
                        </div>
                        <StatusPill
                          label={appt.status}
                          tone={getAppointmentStatusTone(appt.status)}
                        />
                      </div>
                    ))}
                  </div>
                )}
              </section>

              <section className="space-y-3">
                <h2 className="text-base font-semibold text-slate-900">Recent Appointment Activity</h2>
                {overview.recentActivity.length === 0 ? (
                  <EmptyState
                    title="No recent activity"
                    description="Patient requests and scheduling updates will appear here."
                  />
                ) : (
                  <div className="divide-y divide-slate-200 overflow-hidden rounded-xl border border-slate-200 bg-white">
                    {overview.recentActivity.map((item) => (
                      <div key={item._id} className="flex items-center justify-between gap-3 p-4">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-slate-900">
                            {patientName(item.patientId)} — {item.serviceId?.name}
                          </p>
                          <p className="text-xs text-slate-500">
                            {item.doctorId?.name} &middot; Updated{' '}
                            {new Date(item.updatedAt).toLocaleString()}
                          </p>
                        </div>
                        <StatusPill
                          label={item.status}
                          tone={getAppointmentStatusTone(item.status)}
                        />
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          </>
        )
      )}
    </div>
  );
}
