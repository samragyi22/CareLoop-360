import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { EmptyState } from '../components/EmptyState';
import { ErrorBanner } from '../components/ErrorBanner';
import { Pagination } from '../components/Pagination';
import { PageHeader, Sheet, Spinner } from '../components/ui';
import { getApiErrorMessage } from '../services/api';
import { fetchClinicPatients, type ClinicPatientRow } from '../services/clinic.service';
import type { ConsentPurpose, PaginationMeta } from '../services/types';
import { formatRelativeDay } from '../utils/format';

export const CONSENT_SHORT: Record<ConsentPurpose, string> = {
  APPOINTMENT_REMINDERS: 'reminders',
  FOLLOW_UP_CALLS: 'check-in calls',
  PREPARATION_INSTRUCTIONS: 'preparation instructions',
  ADMINISTRATIVE_UPDATES: 'clinic messages',
  VOICE_RECORDING: 'keeping transcripts',
};

export const LANGUAGE_LABEL: Record<string, string> = {
  en: 'English',
  hi: 'Hindi',
  'hi-en': 'Hinglish',
};

export function ClinicPatients() {
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<ClinicPatientRow[] | null>(null);
  const [pagination, setPagination] = useState<PaginationMeta | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = () => {
    setError(null);
    fetchClinicPatients(page)
      .then((result) => {
        setRows(result.items);
        setPagination(result.pagination);
      })
      .catch((err) => setError(getApiErrorMessage(err, 'Could not load patients.')));
  };
  useEffect(load, [page]);

  return (
    <div>
      <PageHeader
        eyebrow="Everyone with a visit at this clinic"
        title="Patients"
        lede="Open a patient to see their timeline: what they told CareLoop, what the clinic sent them, and every visit."
      />
      {error && <ErrorBanner message={error} onRetry={load} />}
      {!rows ? (
        <Spinner label="Opening the patient list" />
      ) : rows.length === 0 ? (
        <EmptyState
          title="No patients yet"
          description="A patient appears here once they have booked a visit with one of your doctors."
        />
      ) : (
        <Sheet flush>
          <div className="overflow-x-auto">
            <table className="ledger">
              <thead>
                <tr>
                  <th>Patient</th>
                  <th>Phone</th>
                  <th>Speaks</th>
                  <th>Visits</th>
                  <th>Latest visit</th>
                  <th>May be called about</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const granted = [
                    ...new Set(
                      row.consents
                        .filter((c) => c.status === 'GRANTED' && c.consentPurpose !== 'VOICE_RECORDING')
                        .map((c) => CONSENT_SHORT[c.consentPurpose])
                    ),
                  ];
                  return (
                    <tr key={row.patient._id}>
                      <td>
                        <Link to={`/clinic/patients/${row.patient._id}`} className="link">
                          {row.patient.userId.name}
                        </Link>
                      </td>
                      <td className="num whitespace-nowrap text-sm">{row.patient.userId.phone ?? '—'}</td>
                      <td>{LANGUAGE_LABEL[row.patient.preferredLanguage] ?? row.patient.preferredLanguage}</td>
                      <td className="num">{row.appointmentCount}</td>
                      <td className="num whitespace-nowrap text-sm">{formatRelativeDay(row.latestAppointmentDate)}</td>
                      <td className="text-sm text-ink-2">
                        {granted.length > 0 ? granted.join(', ') : <span className="text-signal-deep">Nothing: has not agreed to calls</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {pagination && <Pagination pagination={pagination} onPageChange={setPage} />}
        </Sheet>
      )}
    </div>
  );
}
