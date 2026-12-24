import { ConsoleShell, type ShellSection } from './ConsoleShell';

const sections: ShellSection[] = [
  {
    links: [
      { to: '/admin', label: 'Overview', end: true },
      { to: '/admin/clinics', label: 'Clinics' },
      { to: '/admin/users', label: 'People' },
      { to: '/admin/escalations', label: 'Escalations' },
      { to: '/admin/audit-logs', label: 'Audit log' },
    ],
  },
];

export function AdminLayout() {
  return <ConsoleShell tone="admin" subtitle="Admin office" sections={sections} />;
}
