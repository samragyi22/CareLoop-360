import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ErrorBanner } from '../components/ErrorBanner';
import { StatusPill } from '../components/StatusPill';
import { getApiErrorMessage } from '../services/api';
import {
  fetchPatientConsents,
  fetchPatientOverview,
  savePatientConsent,
  updatePatientProfile,
} from '../services/patient.service';
import type {
  CommunicationChannel,
  ConsentPurpose,
  ConsentRecord,
  ConsentStatus,
} from '../services/types';

const CONSENT_ITEMS: Array<{ purpose: ConsentPurpose; channel: CommunicationChannel; label: string }> = [
  { purpose: 'APPOINTMENT_REMINDERS', channel: 'VOICE_CALL', label: 'Appointment Reminders (Phone Voice)' },
  { purpose: 'FOLLOW_UP_CALLS', channel: 'VOICE_CALL', label: 'Follow-Up Calls (Phone Voice)' },
  { purpose: 'PREPARATION_INSTRUCTIONS', channel: 'BROWSER_VOICE', label: 'Prep Instructions (Browser Voice)' },
  { purpose: 'VOICE_RECORDING', channel: 'VOICE_CALL', label: 'Voice Call Recording' },
  { purpose: 'ADMINISTRATIVE_UPDATES', channel: 'EMAIL', label: 'Administrative Updates (Email)' },
];

const LANGUAGES = ['en', 'es', 'fr', 'de', 'hi', 'pt'];
const COMMON_TIMEZONES = [
  'UTC',
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'Europe/London',
  'Europe/Berlin',
  'Asia/Kolkata',
  'Asia/Singapore',
  'Australia/Sydney',
];

export function PatientProfile() {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [preferredLanguage, setPreferredLanguage] = useState('en');
  const [timezone, setTimezone] = useState('UTC');
  const [voiceCalls, setVoiceCalls] = useState(true);
  const [sms, setSms] = useState(false);
  const [emailPref, setEmailPref] = useState(true);

  const [consents, setConsents] = useState<ConsentRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [overview, consentList] = await Promise.all([
        fetchPatientOverview(),
        fetchPatientConsents(),
      ]);
      const p = overview.patient;
      setName(p.userId.name);
      setEmail(p.userId.email);
      setPhone(p.userId.phone ?? '');
      setPreferredLanguage(p.preferredLanguage);
      setTimezone(p.timezone);
      setVoiceCalls(p.communicationPreferences.voiceCalls);
      setSms(p.communicationPreferences.sms);
      setEmailPref(p.communicationPreferences.email);
      setConsents(consentList);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to load profile settings.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      await updatePatientProfile({
        name,
        phone: phone.trim() ? phone.trim() : null,
        preferredLanguage,
        timezone,
        communicationPreferences: {
          voiceCalls,
          sms,
          email: emailPref,
        },
      });
      setMessage('Profile and preferences saved.');
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to save profile changes.'));
    } finally {
      setSaving(false);
    }
  };

  const handleConsentChange = async (
    purpose: ConsentPurpose,
    channel: CommunicationChannel,
    status: ConsentStatus
  ) => {
    setError(null);
    try {
      await savePatientConsent({
        consentPurpose: purpose,
        communicationChannel: channel,
        status,
      });
      setConsents(await fetchPatientConsents());
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to update consent preference.'));
    }
  };

  const getConsentRecord = (purpose: ConsentPurpose, channel: CommunicationChannel) =>
    consents.find((c) => c.consentPurpose === purpose && c.communicationChannel === channel);

  if (loading) {
    return <div className="h-64 animate-pulse rounded-xl border border-slate-200 bg-white" />;
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
          Profile & Communication Consents
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Keep your contact details, language, timezone, and consent records up to date.
        </p>
      </div>

      {error && <ErrorBanner message={error} onRetry={loadData} />}
      {message && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          {message}
        </div>
      )}

      <form
        onSubmit={handleSaveProfile}
        className="space-y-5 rounded-xl border border-slate-200 bg-white p-6"
      >
        <h2 className="text-base font-semibold text-slate-900">Personal Details & Preferences</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="p-name" className="block text-sm font-medium text-slate-700">
              Full Name
            </label>
            <input
              id="p-name"
              required
              minLength={2}
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label htmlFor="p-email" className="block text-sm font-medium text-slate-700">
              Email (read-only)
            </label>
            <input
              id="p-email"
              readOnly
              value={email}
              className="mt-1 block w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-500"
            />
          </div>
          <div>
            <label htmlFor="p-phone" className="block text-sm font-medium text-slate-700">
              Phone Number
            </label>
            <input
              id="p-phone"
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+1 555 123 4567"
              className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label htmlFor="p-lang" className="block text-sm font-medium text-slate-700">
              Preferred Language
            </label>
            <select
              id="p-lang"
              value={preferredLanguage}
              onChange={(e) => setPreferredLanguage(e.target.value)}
              className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              {LANGUAGES.map((l) => (
                <option key={l} value={l}>
                  {l.toUpperCase()}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="p-tz" className="block text-sm font-medium text-slate-700">
              Timezone
            </label>
            <select
              id="p-tz"
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
              className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              {!COMMON_TIMEZONES.includes(timezone) && <option value={timezone}>{timezone}</option>}
              {COMMON_TIMEZONES.map((tz) => (
                <option key={tz} value={tz}>
                  {tz}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="space-y-2 border-t border-slate-100 pt-4">
          <p className="text-sm font-medium text-slate-700">Channel Preferences</p>
          <div className="flex flex-wrap gap-6 text-sm text-slate-700">
            <label className="inline-flex items-center gap-2">
              <input
                type="checkbox"
                checked={voiceCalls}
                onChange={(e) => setVoiceCalls(e.target.checked)}
                className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
              />
              Voice Calls
            </label>
            <label className="inline-flex items-center gap-2">
              <input
                type="checkbox"
                checked={emailPref}
                onChange={(e) => setEmailPref(e.target.checked)}
                className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
              />
              Email
            </label>
            <label className="inline-flex items-center gap-2">
              <input
                type="checkbox"
                checked={sms}
                onChange={(e) => setSms(e.target.checked)}
                className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
              />
              SMS
            </label>
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-60"
          >
            {saving ? 'Saving...' : 'Save Changes'}
          </button>
        </div>
      </form>

      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <div className="border-b border-slate-200 px-6 py-4">
          <h2 className="text-base font-semibold text-slate-900">Consent Records</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Every change records granted or revoked timestamps in MongoDB.
          </p>
        </div>
        <ul className="divide-y divide-slate-200">
          {CONSENT_ITEMS.map((item) => {
            const record = getConsentRecord(item.purpose, item.channel);
            const status = record?.status ?? 'PENDING';
            return (
              <li
                key={`${item.purpose}-${item.channel}`}
                className="flex flex-col justify-between gap-3 px-6 py-4 sm:flex-row sm:items-center"
              >
                <div>
                  <p className="text-sm font-medium text-slate-900">{item.label}</p>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                    <StatusPill
                      label={status}
                      tone={status === 'GRANTED' ? 'ok' : status === 'REVOKED' ? 'error' : 'neutral'}
                    />
                    {record?.grantedAt && (
                      <span>Granted {new Date(record.grantedAt).toLocaleDateString()}</span>
                    )}
                    {record?.revokedAt && (
                      <span>Revoked {new Date(record.revokedAt).toLocaleDateString()}</span>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={status === 'GRANTED'}
                    onClick={() => handleConsentChange(item.purpose, item.channel, 'GRANTED')}
                    className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
                  >
                    Grant
                  </button>
                  <button
                    type="button"
                    disabled={status === 'REVOKED'}
                    onClick={() => handleConsentChange(item.purpose, item.channel, 'REVOKED')}
                    className="rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-medium text-red-800 hover:bg-red-100 disabled:opacity-50"
                  >
                    Revoke
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
