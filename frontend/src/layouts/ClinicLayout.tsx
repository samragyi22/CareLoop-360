import { useCallback, useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { fetchCareSummary, type CareSummary } from '../services/care.service';
import { fetchClinicOverview } from '../services/clinic.service';
import { ConsoleShell, type ShellSection } from './ConsoleShell';

export function ClinicLayout() {
  const location = useLocation();
  const [clinicName, setClinicName] = useState<string | null>(null);
  const [counts, setCounts] = useState<CareSummary['counts'] | null>(null);

  const refresh = useCallback(() => {
    fetchCareSummary()
      .then((summary) => setCounts(summary.counts))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    fetchClinicOverview()
      .then((overview) => setClinicName(overview.clinic.name))
      .catch(() => undefined);
  }, []);

  // The badges follow the work: refreshed on every page change and once a minute in between.
  useEffect(() => {
    refresh();
    const timer = window.setInterval(refresh, 60_000);
    return () => window.clearInterval(timer);
  }, [refresh, location.pathname]);

  const sections: ShellSection[] = [
    {
      links: [
        { to: '/clinic', label: 'Today', end: true },
        {
          to: '/clinic/queue',
          label: 'Response queue',
          count: counts?.openQueue,
          urgent: (counts?.urgentQueue ?? 0) > 0,
        },
        {
          to: '/clinic/calls',
          label: 'Calls & follow-ups',
          count: (counts?.missedCalls ?? 0) + (counts?.needsClarification ?? 0),
          urgent: true,
        },
        { to: '/clinic/appointments', label: 'Appointments' },
        { to: '/clinic/patients', label: 'Patients' },
      ],
    },
    {
      heading: 'Clinic set-up',
      links: [
        { to: '/clinic/doctors', label: 'Doctors' },
        { to: '/clinic/services', label: 'Services' },
        { to: '/clinic/availability', label: 'Consulting hours' },
      ],
    },
  ];

  return <ConsoleShell tone="clinic" subtitle="Clinic desk" context={clinicName} sections={sections} />;
}
