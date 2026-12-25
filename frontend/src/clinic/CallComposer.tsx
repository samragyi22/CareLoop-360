import { Plus, X } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { Modal } from '../components/Modal';
import { Button, Field, Notice, Select, Textarea, Input } from '../components/ui';
import { getApiErrorMessage } from '../services/api';
import { fetchClinicDoctorOptions, placeCall, type OutreachCategory } from '../services/care.service';
import { fetchClinicPatients } from '../services/clinic.service';
import type { DoctorRecord } from '../services/types';
import { ringNoteForClinic, type RingNote } from '../utils/phoneRing';
import { getBrowserTimeZone, zonedInputToIso } from '../utils/timezone';

type Kind = 'INSTRUCTION' | 'FOLLOW_UP';

const CATEGORIES: Array<{ value: OutreachCategory; label: string }> = [
  { value: 'GENERAL', label: 'General message' },
  { value: 'MEDICATION', label: 'Medicine, as prescribed by the doctor' },
  { value: 'PREPARATION', label: 'How to prepare for a visit or test' },
  { value: 'CLINIC_VISIT', label: 'Please come to the clinic' },
  { value: 'APPOINTMENT_UPDATE', label: 'A change to an appointment' },
];

const QUESTION_IDEAS = [
  'How are you feeling since your visit?',
  'Are you able to take your medicines on time?',
  'Have you noticed anything new or worse?',
];

// Sends a call through CareLoop: either the clinician's exact words, read out and checked for
// understanding, or a short set of check-in questions whose answers come back to the chart.
export function CallComposer({
  open,
  onClose,
  onPlaced,
  patient,
  initialKind = 'INSTRUCTION',
}: {
  open: boolean;
  onClose: () => void;
  onPlaced: () => void;
  patient?: { id: string; name: string };
  initialKind?: Kind;
}) {
  const [kind, setKind] = useState<Kind>(initialKind);
  const [patients, setPatients] = useState<Array<{ id: string; name: string }>>([]);
  const [doctors, setDoctors] = useState<DoctorRecord[]>([]);
  const [patientId, setPatientId] = useState(patient?.id ?? '');
  const [doctorId, setDoctorId] = useState('');
  const [category, setCategory] = useState<OutreachCategory>('GENERAL');
  const [message, setMessage] = useState('');
  const [questions, setQuestions] = useState<string[]>(['']);
  const [when, setWhen] = useState<'now' | 'later'>('now');
  const [later, setLater] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [placed, setPlaced] = useState<RingNote | null>(null);

  useEffect(() => {
    if (!open) return;
    setKind(initialKind);
    setPatientId(patient?.id ?? '');
    setDoctorId('');
    setCategory('GENERAL');
    setMessage('');
    setQuestions(['']);
    setWhen('now');
    setLater('');
    setError(null);
    setPlaced(null);
    fetchClinicDoctorOptions().then(setDoctors).catch(() => setDoctors([]));
    if (!patient) {
      fetchClinicPatients(1)
        .then((res) =>
          setPatients(res.items.map((row) => ({ id: row.patient._id, name: row.patient.userId.name })))
        )
        .catch(() => setPatients([]));
    }
  }, [open, patient, initialKind]);

  const filled = questions.map((q) => q.trim()).filter(Boolean);
  const ready =
    Boolean(patientId) &&
    (kind === 'INSTRUCTION' ? message.trim().length >= 4 : filled.length > 0) &&
    (when === 'now' || Boolean(later));

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { phone } = await placeCall({
        patientId,
        kind,
        category: kind === 'INSTRUCTION' ? category : undefined,
        message: kind === 'INSTRUCTION' ? message.trim() : undefined,
        questions: kind === 'FOLLOW_UP' ? filled : undefined,
        doctorId: doctorId || undefined,
        scheduledFor: when === 'later' ? zonedInputToIso(later, getBrowserTimeZone()) : undefined,
      });
      onPlaced();
      if (phone) {
        const name = patient?.name ?? patients.find((p) => p.id === patientId)?.name ?? 'The patient';
        setPlaced(ringNoteForClinic(phone, name));
      } else {
        onClose();
      }
    } catch (err) {
      setError(getApiErrorMessage(err, 'CareLoop could not place this call.'));
    } finally {
      setBusy(false);
    }
  };

  if (placed) {
    return (
      <Modal
        open={open}
        onClose={onClose}
        title={placed.tone === 'good' ? 'Call placed' : placed.tone === 'wait' ? 'Message saved' : 'The phone is not ringing'}
        maxWidthClass="max-w-xl"
      >
        <div className="space-y-5">
          <Notice tone={placed.tone}>{placed.text}</Notice>
          <div className="flex justify-end">
            <Button variant="primary" onClick={onClose}>
              Done
            </Button>
          </div>
        </div>
      </Modal>
    );
  }

  return (
    <Modal open={open} onClose={onClose} title="Phone a patient" maxWidthClass="max-w-xl">
      <form onSubmit={submit} className="space-y-5">
        <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Kind of call">
          {(
            [
              ['INSTRUCTION', 'Read out a message', 'Your words, exactly as written'],
              ['FOLLOW_UP', 'Check in on a patient', 'A few questions; answers go to the chart'],
            ] as const
          ).map(([value, label, detail]) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={kind === value}
              onClick={() => setKind(value)}
              className={`flex flex-col rounded-control border-[1.5px] px-4 py-3.5 text-left transition-colors ${
                kind === value ? 'border-brand bg-brand-wash' : 'border-rule-2 bg-sheet hover:border-brand'
              }`}
            >
              <span className={`block font-semibold ${kind === value ? 'text-brand-deep' : 'text-ink'}`}>
                {label}
              </span>
              <span className="mt-0.5 block text-sm text-ink-3">{detail}</span>
            </button>
          ))}
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Patient">
            {patient ? (
              <p className="field !bg-well">{patient.name}</p>
            ) : (
              <Select required value={patientId} onChange={(e) => setPatientId(e.target.value)}>
                <option value="">Choose a patient</option>
                {patients.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="On behalf of">
            <Select value={doctorId} onChange={(e) => setDoctorId(e.target.value)}>
              <option value="">The clinic</option>
              {doctors.map((d) => (
                <option key={d._id} value={d._id}>
                  {d.name}
                </option>
              ))}
            </Select>
          </Field>
        </div>

        {kind === 'INSTRUCTION' ? (
          <>
            <Field label="What is it about?">
              <Select value={category} onChange={(e) => setCategory(e.target.value as OutreachCategory)}>
                {CATEGORIES.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field
              label="Message to read out"
              hint={
                <>
                  CareLoop reads this word for word, in whichever language you write it, then asks
                  the patient whether they understood. <span className="num">{message.length}/1000</span>
                </>
              }
            >
              <Textarea
                rows={4}
                maxLength={1000}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="For example: Please take the blood pressure tablet once every morning after breakfast."
                className="doctor-words"
              />
            </Field>
          </>
        ) : (
          <div>
            <p className="label mb-1.5">Questions to ask</p>
            <div className="space-y-2">
              {questions.map((q, index) => (
                <div key={index} className="flex gap-2">
                  <Input
                    value={q}
                    maxLength={240}
                    placeholder={QUESTION_IDEAS[index] ?? 'Another question'}
                    onChange={(e) =>
                      setQuestions((list) => list.map((item, i) => (i === index ? e.target.value : item)))
                    }
                  />
                  {questions.length > 1 && (
                    <button
                      type="button"
                      aria-label="Remove this question"
                      className="btn btn-quiet"
                      onClick={() => setQuestions((list) => list.filter((_, i) => i !== index))}
                    >
                      <X className="h-4 w-4" />
                    </button>
                  )}
                </div>
              ))}
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
              {questions.length < 5 && (
                <button
                  type="button"
                  className="link flex items-center gap-1 text-sm"
                  onClick={() => setQuestions((list) => [...list, ''])}
                >
                  <Plus className="h-3.5 w-3.5" /> Add a question
                </button>
              )}
              {filled.length === 0 && (
                <button type="button" className="link text-sm" onClick={() => setQuestions(QUESTION_IDEAS)}>
                  Use the usual three
                </button>
              )}
            </div>
            <p className="mt-2 text-sm text-ink-3">
              CareLoop asks each in turn and writes down the answers in the patient’s own words. It
              does not comment on them.
            </p>
          </div>
        )}

        <fieldset>
          <legend className="label mb-1.5">When</legend>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <label className="flex items-center gap-2">
              <input type="radio" name="when" checked={when === 'now'} onChange={() => setWhen('now')} className="h-[1.1rem] w-[1.1rem] accent-brand" />
              Ring now
            </label>
            <label className="flex items-center gap-2">
              <input type="radio" name="when" checked={when === 'later'} onChange={() => setWhen('later')} className="h-[1.1rem] w-[1.1rem] accent-brand" />
              At a set time
            </label>
            {when === 'later' && (
              <Input
                type="datetime-local"
                required
                value={later}
                onChange={(e) => setLater(e.target.value)}
                className="!w-auto"
              />
            )}
          </div>
          <p className="mt-2 text-sm text-ink-3">
            The calling agent rings the patient’s phone, checks who has answered, reads this out and
            brings back their reply. If nobody picks up, you can ring again for three days.
          </p>
        </fieldset>

        {error && <Notice tone="alert">{error}</Notice>}

        <div className="flex justify-end gap-2 border-t border-rule pt-4">
          <Button variant="quiet" onClick={onClose} disabled={busy}>
            Not now
          </Button>
          <Button type="submit" variant="primary" loading={busy} disabled={!ready}>
            {when === 'now' ? 'Place the call' : 'Schedule the call'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
