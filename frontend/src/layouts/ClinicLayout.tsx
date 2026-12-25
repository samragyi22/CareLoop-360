import {
  CalendarDays,
  ClipboardList,
  Clock,
  MessageCircleQuestion,
  PhoneOutgoing,
  Stethoscope,
  Sun,
  Users,
} from 'lucide-react';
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
        { to: '/clinic', label: 'Today', icon: Sun, end: true },
        {
          to: '/clinic/queue',
          label: 'Response queue',
          icon: MessageCircleQuestion,
          count: counts?.openQueue,
          urgent: (counts?.urgentQueue ?? 0) > 0,
        },
        {
          to: '/clinic/calls',
          label: 'Calling agent',
          icon: PhoneOutgoing,
          count: (counts?.missedCalls ?? 0) + (counts?.needsClarification ?? 0),
          urgent: true,
        },
        { to: '/clinic/appointments', label: 'Appointments', icon: CalendarDays },
        { to: '/clinic/patients', label: 'Patients', icon: Users },
      ],
    },
    {
      heading: 'Clinic set-up',
      links: [
        { to: '/clinic/doctors', label: 'Doctors', icon: Stethoscope },
        { to: '/clinic/services', label: 'Services', icon: ClipboardList },
        { to: '/clinic/availability', label: 'Consulting hours', icon: Clock },
      ],
    },
  ];

  return <ConsoleShell tone="clinic" subtitle="Clinic desk" context={clinicName} sections={sections} />;
}
