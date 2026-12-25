import { Building2, LayoutDashboard, ScrollText, TriangleAlert, Users } from 'lucide-react';
import { ConsoleShell, type ShellSection } from './ConsoleShell';

const sections: ShellSection[] = [
  {
    links: [
      { to: '/admin', label: 'Overview', icon: LayoutDashboard, end: true },
      { to: '/admin/clinics', label: 'Clinics', icon: Building2 },
      { to: '/admin/users', label: 'People', icon: Users },
      { to: '/admin/escalations', label: 'Escalations', icon: TriangleAlert },
      { to: '/admin/audit-logs', label: 'Audit log', icon: ScrollText },
    ],
  },
];

export function AdminLayout() {
  return <ConsoleShell tone="admin" subtitle="Admin office" sections={sections} />;
}
