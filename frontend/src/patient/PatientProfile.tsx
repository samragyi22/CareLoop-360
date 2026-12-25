import { Phone, Plus } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ConfirmModal } from '../components/ConfirmModal';
import { ErrorBanner } from '../components/ErrorBanner';
import { Button, Field, Input, Notice, PageHeader, Select, Sheet, Spinner, Stamp } from '../components/ui';
import { getApiErrorMessage } from '../services/api';
import {
  authorizeCaregiver,
  fetchMyCaregivers,
  revokeCaregiver,
  ringMyPhone,
  type CaregiverRecord,
} from '../services/care.service';
import {
  fetchPatientConsents,
  fetchPatientOverview,
  savePatientConsent,
  updatePatientProfile,
} from '../services/patient.service';
import type { ConsentPurpose, ConsentRecord, PatientProfileRecord } from '../services/types';
import { formatDay } from '../utils/format';
import { ringNoteForPatient, type RingNote } from '../utils/phoneRing';
import { getBrowserTimeZone, sameClock } from '../utils/timezone';

const LANGUAGES = [
  { value: 'en', label: 'English' },
  { value: 'hi', label: 'हिन्दी' },
  { value: 'hi-en', label: 'Hinglish' },
];

const TIMEZONES = [
  'Asia/Kolkata',
  'Asia/Dubai',
  'Asia/Singapore',
  'Europe/London',
  'America/New_York',
  'America/Los_Angeles',
  'Australia/Sydney',
  'UTC',
];

const PERMISSIONS: Array<{ purpose: ConsentPurpose; title: string; detail: string }> = [
  {
    purpose: 'APPOINTMENT_REMINDERS',
    title: 'Appointment reminders',
    detail: 'A call the day before a confirmed visit, with how to prepare.',
  },
  {
    purpose: 'FOLLOW_UP_CALLS',
    title: 'Check-in calls',
    detail: 'When my doctor wants to know how I am doing after a visit.',
  },
  {
    purpose: 'PREPARATION_INSTRUCTIONS',
    title: 'How to prepare',
    detail: 'Instructions before a test or procedure.',
  },
  {
    purpose: 'ADMINISTRATIVE_UPDATES',
    title: 'Messages from my clinic',
    detail: 'Anything else my doctor asks CareLoop to tell me, read out exactly as written.',
  },
  {
    purpose: 'VOICE_RECORDING',
    title: 'Keep a written record of my calls',
    detail: 'Lets my clinic read what was said, word for word. Without this only a short summary is kept.',
  },
];

const VOICE_CHANNELS = ['VOICE_CALL', 'BROWSER_VOICE'];

function Switch({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative h-7 w-12 shrink-0 rounded-full transition-colors ${
        checked ? 'bg-brand' : 'bg-ink-3'
      }`}
    >
      <span
        className={`absolute top-1 h-5 w-5 rounded-full bg-white transition-[left] ${
          checked ? 'left-6' : 'left-1'
        }`}
      />
    </button>
  );
}

export function PatientProfile() {
  const [profile, setProfile] = useState<PatientProfileRecord | null>(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [language, setLanguage] = useState('en');
  const [timezone, setTimezone] = useState('Asia/Kolkata');
  const [consents, setConsents] = useState<ConsentRecord[]>([]);
  const [caregivers, setCaregivers] = useState<CaregiverRecord[]>([]);

  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [ringing, setRinging] = useState(false);
  const [ring, setRing] = useState<RingNote | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyPurpose, setBusyPurpose] = useState<ConsentPurpose | null>(null);

  const [adding, setAdding] = useState(false);
  const [cgName, setCgName] = useState('');
  const [cgRelation, setCgRelation] = useState('');
  const [cgPhone, setCgPhone] = useState('');
  const [cgUpdates, setCgUpdates] = useState(true);
  const [cgAppointments, setCgAppointments] = useState(false);
  const [cgBusy, setCgBusy] = useState(false);
  const [cgError, setCgError] = useState<string | null>(null);
  const [toRevoke, setToRevoke] = useState<CaregiverRecord | null>(null);

  const load = useCallback(async () => {
    try {
      const [overview, consentList, caregiverList] = await Promise.all([
        fetchPatientOverview(),
        fetchPatientConsents(),
        fetchMyCaregivers(),
      ]);
      const p = overview.patient;
      setProfile(p);
      setName(p.userId.name);
      setPhone(p.userId.phone ?? '');
      setLanguage(p.preferredLanguage);
      setTimezone(p.timezone);
      setConsents(consentList);
      setCaregivers(caregiverList);
      setError(null);
    } catch (err) {
      setError(getApiErrorMessage(err, 'We could not load your details.'));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const saveProfile = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setSaved(false);
    setError(null);
    try {
      await updatePatientProfile({
        name,
        phone: phone.trim() ? phone.trim() : null,
        preferredLanguage: language,
        timezone,
      });
      setSaved(true);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Your details were not saved.'));
    } finally {
      setSaving(false);
    }
  };

  // Rings the number in the box, so a number just typed is saved first.
  const ringMe = async () => {
    setRinging(true);
    setRing(null);
    try {
      await updatePatientProfile({ phone: phone.trim() || null });
      setRing(ringNoteForPatient(await ringMyPhone()));
    } catch (err) {
      setRing({ tone: 'alert', text: getApiErrorMessage(err, 'CareLoop could not ring your phone.') });
    } finally {
      setRinging(false);
    }
  };

  const isGranted = (purpose: ConsentPurpose) =>
    consents.some(
      (c) =>
        c.consentPurpose === purpose &&
        c.status === 'GRANTED' &&
        (purpose === 'VOICE_RECORDING' || VOICE_CHANNELS.includes(c.communicationChannel))
    );

  const setPermission = async (purpose: ConsentPurpose, allow: boolean) => {
    setBusyPurpose(purpose);
    setError(null);
    try {
      if (allow) {
        await savePatientConsent({ consentPurpose: purpose, communicationChannel: 'BROWSER_VOICE', status: 'GRANTED' });
      } else {
        // Withdraw every earlier yes for this purpose, whichever way it was given.
        const granted = consents.filter((c) => c.consentPurpose === purpose && c.status === 'GRANTED');
        for (const consent of granted) {
          await savePatientConsent({
            consentPurpose: purpose,
            communicationChannel: consent.communicationChannel,
            status: 'REVOKED',
          });
        }
      }
      setConsents(await fetchPatientConsents());
    } catch (err) {
      setError(getApiErrorMessage(err, 'That choice was not saved.'));
    } finally {
      setBusyPurpose(null);
    }
  };

  const addCaregiver = async (event: FormEvent) => {
    event.preventDefault();
    setCgBusy(true);
    setCgError(null);
    try {
      await authorizeCaregiver({
        name: cgName.trim(),
        relationship: cgRelation.trim(),
        phone: cgPhone.trim(),
        canReceiveUpdates: cgUpdates,
        canManageAppointments: cgAppointments,
      });
      setCaregivers(await fetchMyCaregivers());
      setAdding(false);
      setCgName('');
      setCgRelation('');
      setCgPhone('');
      setCgUpdates(true);
      setCgAppointments(false);
    } catch (err) {
      setCgError(getApiErrorMessage(err, 'The caregiver was not added.'));
    } finally {
      setCgBusy(false);
    }
  };

  const confirmRevoke = async () => {
    if (!toRevoke) return;
    setCgBusy(true);
    try {
      await revokeCaregiver(toRevoke._id);
      setCaregivers(await fetchMyCaregivers());
      setToRevoke(null);
    } catch (err) {
      setError(getApiErrorMessage(err, 'The caregiver was not removed.'));
    } finally {
      setCgBusy(false);
    }
  };

  if (!profile) {
    return error ? <ErrorBanner message={error} onRetry={() => void load()} /> : <Spinner label="Opening your details" />;
  }

  const activeCaregivers = caregivers.filter((c) => c.status === 'AUTHORIZED');
  const timezones = TIMEZONES.includes(timezone) ? TIMEZONES : [timezone, ...TIMEZONES];

  return (
    <div>
      <PageHeader
        eyebrow="Yours to decide"
        title="My details"
        lede="How CareLoop should speak to you, what your clinic may call you about, and who else it may keep informed."
      />
      {error && (
        <div className="mb-6">
          <ErrorBanner message={error} />
        </div>
      )}

      <div className="grid gap-8 lg:grid-cols-[1fr_1.15fr]">
        <Sheet title="About me">
          <form onSubmit={saveProfile} className="space-y-4">
            <Field label="Full name">
              <Input required minLength={2} value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
            <Field label="Phone" hint="Your clinic’s messages reach you by a phone call to this number.">
              <Input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+91 …" />
            </Field>
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <Button
                  small
                  variant="line"
                  icon={<Phone className="h-4 w-4" />}
                  loading={ringing}
                  disabled={!phone.trim()}
                  onClick={() => void ringMe()}
                >
                  Ring my phone now
                </Button>
                <span className="text-sm text-ink-3">Saves this number, then reads you what your clinic has waiting.</span>
              </div>
              {ring && (
                <div role="status">
                  <Notice tone={ring.tone}>{ring.text}</Notice>
                </div>
              )}
            </div>
            <Field label="Email" hint="Used to sign in. Ask your clinic if this needs to change.">
              <Input value={profile.userId.email} disabled />
            </Field>
            <fieldset>
              <legend className="label mb-1.5">CareLoop should speak to me in</legend>
              <div className="grid grid-cols-3 gap-2">
                {LANGUAGES.map((option) => (
                  <label
                    key={option.value}
                    className={`cursor-pointer rounded-control border-[1.5px] px-3 py-2.5 text-center font-medium transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-brand ${
                      language === option.value
                        ? 'border-brand bg-brand-wash text-brand-deep'
                        : 'border-rule-2 bg-sheet text-ink-2 hover:border-ink-3'
                    }`}
                  >
                    <input
                      type="radio"
                      name="language"
                      className="sr-only"
                      checked={language === option.value}
                      onChange={() => setLanguage(option.value)}
                    />
                    {option.label}
                  </label>
                ))}
              </div>
              <p className="mt-1.5 text-sm text-ink-3">
                It will still follow you if you switch language in the middle of a call.
              </p>
            </fieldset>
            <Field
              label="Where I am"
              hint={
                !sameClock(timezone, getBrowserTimeZone()) ? (
                  <button type="button" className="link" onClick={() => setTimezone(getBrowserTimeZone())}>
                    Use this device’s setting ({getBrowserTimeZone()})
                  </button>
                ) : (
                  'So “tomorrow morning” means your tomorrow morning.'
                )
              }
            >
              <Select value={timezone} onChange={(e) => setTimezone(e.target.value)}>
                {timezones.map((tz) => (
                  <option key={tz} value={tz}>
                    {tz.replace(/_/g, ' ').replace('/', ' — ')}
                  </option>
                ))}
              </Select>
            </Field>
            <div className="flex items-center gap-3 pt-1">
              <Button type="submit" variant="primary" loading={saving}>
                Save my details
              </Button>
              {saved && <span className="font-medium text-ok">Saved.</span>}
            </div>
          </form>
        </Sheet>

        <div className="space-y-8">
          <Sheet
            title="What my clinic may call me about"
            note="CareLoop will not place a call you have not agreed to. You can change your mind at any time."
            flush
          >
            <ul className="divide-y divide-rule">
              {PERMISSIONS.map((item) => {
                const on = isGranted(item.purpose);
                return (
                  <li key={item.purpose} className="flex items-start justify-between gap-5 px-5 py-3.5">
                    <div>
                      <p className="font-semibold text-ink">{item.title}</p>
                      <p className="text-[0.95rem] text-ink-2">{item.detail}</p>
                    </div>
                    <Switch
                      checked={on}
                      label={item.title}
                      disabled={busyPurpose === item.purpose}
                      onChange={(next) => void setPermission(item.purpose, next)}
                    />
                  </li>
                );
              })}
            </ul>
          </Sheet>

          <Sheet
            title="Caregivers"
            note="Family or friends your clinic may keep informed. Only you can add or remove them."
            action={
              !adding && (
                <Button small icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setAdding(true)}>
                  Add someone
                </Button>
              )
            }
            flush
          >
            {activeCaregivers.length === 0 && !adding && (
              <p className="px-5 py-5 text-ink-3">Nobody yet. Your clinic will speak only to you.</p>
            )}
            {activeCaregivers.length > 0 && (
              <ul className="divide-y divide-rule">
                {activeCaregivers.map((c) => (
                  <li key={c._id} className="flex flex-wrap items-start justify-between gap-3 px-5 py-3.5">
                    <div>
                      <p className="font-semibold text-ink">
                        {c.name} <span className="font-normal text-ink-3">· {c.relationship}</span>
                      </p>
                      <p className="num text-sm text-ink-2">{c.phone}</p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1.5">
                        {c.canReceiveUpdates && <Stamp tone="good">May hear updates</Stamp>}
                        {c.canManageAppointments && <Stamp tone="good">May arrange visits</Stamp>}
                        <span className="text-sm text-ink-3">since {formatDay(c.authorizedAt)}</span>
                      </div>
                    </div>
                    <Button small variant="quiet" onClick={() => setToRevoke(c)}>
                      Remove
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            {adding && (
              <form onSubmit={addCaregiver} className="space-y-4 border-t border-rule px-5 py-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Their name">
                    <Input required minLength={2} value={cgName} onChange={(e) => setCgName(e.target.value)} />
                  </Field>
                  <Field label="How they are related to you">
                    <Input
                      required
                      minLength={2}
                      value={cgRelation}
                      onChange={(e) => setCgRelation(e.target.value)}
                      placeholder="Son, wife, neighbour…"
                    />
                  </Field>
                </div>
                <Field label="Their phone">
                  <Input type="tel" required value={cgPhone} onChange={(e) => setCgPhone(e.target.value)} placeholder="+91 …" />
                </Field>
                <div className="space-y-2 text-[0.95rem] text-ink-2">
                  <label className="flex items-start gap-2">
                    <input type="checkbox" checked={cgUpdates} onChange={(e) => setCgUpdates(e.target.checked)} className="mt-1 h-[1.1rem] w-[1.1rem] shrink-0 accent-brand" />
                    My clinic may tell them about my appointments and instructions
                  </label>
                  <label className="flex items-start gap-2">
                    <input type="checkbox" checked={cgAppointments} onChange={(e) => setCgAppointments(e.target.checked)} className="mt-1 h-[1.1rem] w-[1.1rem] shrink-0 accent-brand" />
                    They may arrange or change appointments for me
                  </label>
                </div>
                {cgError && <Notice tone="alert">{cgError}</Notice>}
                <div className="flex justify-end gap-2">
                  <Button variant="quiet" onClick={() => setAdding(false)} disabled={cgBusy}>
                    Not now
                  </Button>
                  <Button type="submit" variant="primary" loading={cgBusy}>
                    Authorise this person
                  </Button>
                </div>
              </form>
            )}
          </Sheet>
        </div>
      </div>

      <ConfirmModal
        open={toRevoke !== null}
        title="Remove this caregiver?"
        message={`${toRevoke?.name ?? 'They'} will no longer be someone your clinic may keep informed. You can add them again later.`}
        confirmLabel="Remove"
        loading={cgBusy}
        onConfirm={() => void confirmRevoke()}
        onClose={() => setToRevoke(null)}
      />
    </div>
  );
}
