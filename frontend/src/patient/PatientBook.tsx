import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { EmptyState } from '../components/EmptyState';
import { ErrorBanner } from '../components/ErrorBanner';
import { getApiErrorMessage } from '../services/api';
import {
  fetchCatalogDoctors,
  fetchCatalogServices,
  fetchDoctorSlots,
  fetchVerifiedClinics,
  requestAppointment,
} from '../services/patient.service';
import type { ClinicRecord, DoctorRecord, ServiceRecord, TimeSlot } from '../services/types';

function getDefaultDate() {
  const d = new Date(Date.now() + 24 * 60 * 60 * 1000);
  return d.toISOString().slice(0, 10);
}

export function PatientBook() {
  const navigate = useNavigate();
  const [clinics, setClinics] = useState<ClinicRecord[]>([]);
  const [doctors, setDoctors] = useState<DoctorRecord[]>([]);
  const [services, setServices] = useState<ServiceRecord[]>([]);
  const [slots, setSlots] = useState<TimeSlot[]>([]);

  const [clinicId, setClinicId] = useState('');
  const [doctorId, setDoctorId] = useState('');
  const [serviceId, setServiceId] = useState('');
  const [date, setDate] = useState(getDefaultDate());
  const [selectedSlot, setSelectedSlot] = useState<TimeSlot | null>(null);
  const [reason, setReason] = useState('');

  const [loadingClinics, setLoadingClinics] = useState(true);
  const [loadingClinicDetails, setLoadingClinicDetails] = useState(false);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadClinics = useCallback(async () => {
    setLoadingClinics(true);
    setError(null);
    try {
      setClinics(await fetchVerifiedClinics());
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to load verified clinics.'));
    } finally {
      setLoadingClinics(false);
    }
  }, []);

  useEffect(() => {
    void loadClinics();
  }, [loadClinics]);

  useEffect(() => {
    setDoctorId('');
    setServiceId('');
    setDoctors([]);
    setServices([]);
    setSlots([]);
    setSelectedSlot(null);
    if (!clinicId) return;

    let active = true;
    setLoadingClinicDetails(true);
    Promise.all([fetchCatalogDoctors(clinicId), fetchCatalogServices(clinicId)])
      .then(([docList, svcList]) => {
        if (!active) return;
        setDoctors(docList);
        setServices(svcList);
      })
      .catch((err) => {
        if (active) setError(getApiErrorMessage(err, 'Unable to load clinic doctors/services.'));
      })
      .finally(() => {
        if (active) setLoadingClinicDetails(false);
      });

    return () => {
      active = false;
    };
  }, [clinicId]);

  useEffect(() => {
    setSlots([]);
    setSelectedSlot(null);
    if (!doctorId || !serviceId || !date) return;

    let active = true;
    setLoadingSlots(true);
    setError(null);
    fetchDoctorSlots(doctorId, serviceId, date)
      .then((res) => {
        if (active) setSlots(res.slots);
      })
      .catch((err) => {
        if (active) setError(getApiErrorMessage(err, 'Unable to load available time slots.'));
      })
      .finally(() => {
        if (active) setLoadingSlots(false);
      });

    return () => {
      active = false;
    };
  }, [doctorId, serviceId, date]);

  const selectedService = services.find((s) => s._id === serviceId);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedSlot) {
      setError('Please select an available time slot.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await requestAppointment({
        clinicId,
        doctorId,
        serviceId,
        appointmentDate: selectedSlot.start,
        timezone: selectedSlot.timezone,
        reason: reason.trim() || undefined,
      });
      navigate('/patient/appointments', { replace: true });
    } catch (err) {
      setError(getApiErrorMessage(err, 'Failed to submit appointment request.'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
          Request an Appointment
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Slots are calculated in real time from each doctor’s configured availability. Requests
          remain <strong>REQUESTED</strong> until reviewed by clinic staff.
        </p>
      </div>

      {error && <ErrorBanner message={error} />}

      {loadingClinics ? (
        <div className="h-48 animate-pulse rounded-xl border border-slate-200 bg-white" />
      ) : clinics.length === 0 ? (
        <EmptyState
          title="No verified clinics available"
          description="Clinics must be verified by an administrator before accepting appointment requests."
        />
      ) : (
        <form
          onSubmit={handleSubmit}
          className="space-y-6 rounded-xl border border-slate-200 bg-white p-6"
        >
          <div className="grid gap-5 sm:grid-cols-2">
            <div>
              <label htmlFor="clinic" className="block text-sm font-medium text-slate-700">
                Clinic
              </label>
              <select
                id="clinic"
                required
                value={clinicId}
                onChange={(e) => setClinicId(e.target.value)}
                className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-100"
              >
                <option value="">Select a verified clinic</option>
                {clinics.map((c) => (
                  <option key={c._id} value={c._id}>
                    {c.name} — {c.address.city}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="date" className="block text-sm font-medium text-slate-700">
                Preferred Date
              </label>
              <input
                id="date"
                type="date"
                required
                min={new Date().toISOString().slice(0, 10)}
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-100"
              />
            </div>

            <div>
              <label htmlFor="doctor" className="block text-sm font-medium text-slate-700">
                Doctor
              </label>
              <select
                id="doctor"
                required
                disabled={!clinicId || loadingClinicDetails}
                value={doctorId}
                onChange={(e) => setDoctorId(e.target.value)}
                className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 disabled:bg-slate-100 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-100"
              >
                <option value="">
                  {loadingClinicDetails ? 'Loading doctors...' : 'Select a doctor'}
                </option>
                {doctors.map((d) => (
                  <option key={d._id} value={d._id}>
                    {d.name} ({d.specialty})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="service" className="block text-sm font-medium text-slate-700">
                Service
              </label>
              <select
                id="service"
                required
                disabled={!clinicId || loadingClinicDetails}
                value={serviceId}
                onChange={(e) => setServiceId(e.target.value)}
                className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 disabled:bg-slate-100 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-100"
              >
                <option value="">
                  {loadingClinicDetails ? 'Loading services...' : 'Select a service'}
                </option>
                {services.map((s) => (
                  <option key={s._id} value={s._id}>
                    {s.name} ({s.durationMinutes} min)
                  </option>
                ))}
              </select>
            </div>
          </div>

          {selectedService && selectedService.preparationInstructions && (
            <div className="rounded-lg border border-sky-200 bg-sky-50 p-4 text-sm text-sky-900">
              <p className="font-semibold">Clinic Preparation Instructions</p>
              <p className="mt-1">{selectedService.preparationInstructions}</p>
            </div>
          )}

          <div>
            <p className="text-sm font-medium text-slate-700">Available Time Slots</p>
            {!doctorId || !serviceId ? (
              <p className="mt-2 text-sm text-slate-500">
                Select a clinic, doctor, service, and date to load open slots.
              </p>
            ) : loadingSlots ? (
              <div className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-6">
                {[0, 1, 2, 3, 4, 5].map((i) => (
                  <div key={i} className="h-9 animate-pulse rounded-lg bg-slate-100" />
                ))}
              </div>
            ) : slots.length === 0 ? (
              <p className="mt-2 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600">
                No open slots available for this doctor on {date}. Try another date.
              </p>
            ) : (
              <div className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-6">
                {slots.map((slot) => {
                  const selected = selectedSlot?.start === slot.start;
                  return (
                    <button
                      key={slot.start}
                      type="button"
                      onClick={() => setSelectedSlot(slot)}
                      className={`rounded-lg border px-2 py-2 text-sm font-medium transition ${
                        selected
                          ? 'border-teal-700 bg-teal-700 text-white'
                          : 'border-slate-200 bg-white text-slate-800 hover:border-teal-400 hover:bg-teal-50'
                      }`}
                    >
                      {slot.displayTime}
                    </button>
                  );
                })}
              </div>
            )}
            {selectedSlot && (
              <p className="mt-2 text-xs text-slate-500">
                Selected: {selectedSlot.displayTime} ({selectedSlot.timezone})
              </p>
            )}
          </div>

          <div>
            <label htmlFor="reason" className="block text-sm font-medium text-slate-700">
              Reason or coordination note <span className="font-normal text-slate-400">(optional)</span>
            </label>
            <textarea
              id="reason"
              rows={3}
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-100"
              placeholder="Briefly describe the visit reason..."
            />
          </div>

          <div className="flex justify-end gap-3">
            <button
              type="button"
              onClick={() => navigate('/patient')}
              className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || !selectedSlot}
              className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-medium text-white hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {submitting ? 'Submitting...' : 'Submit Request'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
