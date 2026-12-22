import { ArrowRight, Building2, Mic, ShieldCheck, User } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { getApiErrorMessage } from '../services/api';
import { getHealthStatus, type HealthResponse } from '../services/auth.service';
import { BrandLogo } from './BrandLogo';
import { StatusPill } from './StatusPill';

export function LandingView() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    getHealthStatus()
      .then((res) => {
        if (active) setHealth(res);
      })
      .catch((err) => {
        if (active) setHealthError(getApiErrorMessage(err, 'API unreachable'));
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between px-4 sm:px-6">
          <BrandLogo subtitle="Phase 1 Foundation" />
          <div className="flex items-center gap-2">
            <Link
              to="/login"
              className="rounded-lg border border-slate-200 px-3.5 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-100"
            >
              Sign in
            </Link>
            <Link
              to="/register"
              className="rounded-lg bg-teal-700 px-3.5 py-1.5 text-sm font-medium text-white hover:bg-teal-800"
            >
              Patient Sign Up
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 py-12 sm:px-6 sm:py-16">
        <div className="max-w-2xl">
          <div className="inline-flex items-center gap-1.5 rounded-full border border-teal-200 bg-teal-50 px-3 py-1 text-xs font-medium text-teal-800">
            <Mic className="h-3.5 w-3.5" />
            Voice-First Healthcare Coordination
          </div>
          <h1 className="mt-4 text-3xl font-semibold tracking-tight text-slate-900 sm:text-4xl">
            CareLoop unified portal for patients, clinics, and administrators.
          </h1>
          <p className="mt-3 text-base text-slate-600">
            All patient AI coordination in CareLoop is voice-based (browser voice and outbound phone
            calls). Voice integrations begin in Phase 3 — this Phase 1 foundation establishes the
            authenticated React application, modular Express API, MongoDB models, and background
            worker.
          </p>
        </div>

        <div className="mt-8 flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white px-5 py-4 text-sm">
          <span className="font-medium text-slate-700">Live Backend Status:</span>
          {health ? (
            <>
              <StatusPill
                label={`API: ${health.status}`}
                tone={health.status === 'ok' ? 'ok' : 'warn'}
              />
              <StatusPill
                label={`Database: ${health.database.state}`}
                tone={health.database.connected ? 'ok' : 'error'}
              />
            </>
          ) : healthError ? (
            <StatusPill label={`Unavailable (${healthError})`} tone="error" />
          ) : (
            <StatusPill label="Checking..." tone="neutral" />
          )}
        </div>

        <div className="mt-8 grid gap-4 sm:grid-cols-3">
          <Link
            to="/patient"
            className="group rounded-xl border border-slate-200 bg-white p-6 transition hover:border-teal-300 hover:shadow-sm"
          >
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-teal-50 text-teal-700">
              <User className="h-5 w-5" />
            </div>
            <h2 className="mt-4 flex items-center gap-1.5 text-base font-semibold text-slate-900">
              Patient Portal
              <ArrowRight className="h-4 w-4 text-slate-400 transition group-hover:translate-x-0.5 group-hover:text-teal-700" />
            </h2>
            <p className="mt-1 text-sm text-slate-600">Route: /patient (PATIENT role)</p>
          </Link>

          <Link
            to="/clinic"
            className="group rounded-xl border border-slate-200 bg-white p-6 transition hover:border-sky-300 hover:shadow-sm"
          >
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-sky-50 text-sky-700">
              <Building2 className="h-5 w-5" />
            </div>
            <h2 className="mt-4 flex items-center gap-1.5 text-base font-semibold text-slate-900">
              Clinic Console
              <ArrowRight className="h-4 w-4 text-slate-400 transition group-hover:translate-x-0.5 group-hover:text-sky-700" />
            </h2>
            <p className="mt-1 text-sm text-slate-600">Route: /clinic (CLINIC_STAFF role)</p>
          </Link>

          <Link
            to="/admin"
            className="group rounded-xl border border-slate-200 bg-white p-6 transition hover:border-slate-400 hover:shadow-sm"
          >
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-slate-100 text-slate-800">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <h2 className="mt-4 flex items-center gap-1.5 text-base font-semibold text-slate-900">
              Admin Console
              <ArrowRight className="h-4 w-4 text-slate-400 transition group-hover:translate-x-0.5 group-hover:text-slate-900" />
            </h2>
            <p className="mt-1 text-sm text-slate-600">Route: /admin (ADMIN role)</p>
          </Link>
        </div>
      </main>
    </div>
  );
}
