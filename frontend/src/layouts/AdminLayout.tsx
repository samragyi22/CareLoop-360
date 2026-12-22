import { AlertTriangle, Building2, FileText, LayoutDashboard, LogOut, Menu, ShieldCheck, Users, X } from 'lucide-react';
import { useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';

const navItems = [
  { to: '/admin', label: 'Overview', icon: LayoutDashboard, end: true },
  { to: '/admin/clinics', label: 'Clinics', icon: Building2 },
  { to: '/admin/users', label: 'Users & Staff', icon: Users },
  { to: '/admin/escalations', label: 'Escalations', icon: AlertTriangle },
  { to: '/admin/audit-logs', label: 'Audit Logs', icon: FileText },
];

export function AdminLayout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [menuOpen, setMenuOpen] = useState(false);

  const handleLogout = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  const linkClass = ({ isActive }: { isActive: boolean }) =>
    `flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition ${
      isActive ? 'bg-slate-800 text-white' : 'text-slate-300 hover:bg-slate-800/60 hover:text-white'
    }`;

  return (
    <div className="min-h-screen bg-slate-100">
      <div className="flex min-h-screen flex-col md:flex-row">
        <aside className="hidden bg-slate-900 text-slate-100 md:flex md:w-64 md:flex-col">
          <div className="flex h-16 items-center border-b border-slate-800 px-5">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-teal-600 text-white">
                <ShieldCheck className="h-4 w-4" />
              </div>
              <div className="leading-tight">
                <span className="block text-sm font-semibold">CareLoop</span>
                <span className="block text-[11px] text-slate-400">System Admin</span>
              </div>
            </div>
          </div>
          <nav className="flex-1 space-y-1 p-4">
            {navItems.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink key={item.to} to={item.to} end={item.end} className={linkClass}>
                  <Icon className="h-4 w-4 shrink-0" />
                  {item.label}
                </NavLink>
              );
            })}
          </nav>
          <div className="m-4 rounded-xl border border-slate-800 bg-slate-800/50 p-3.5 text-xs text-slate-400">
            All administrative actions are persisted to the immutable audit log.
          </div>
        </aside>

        {menuOpen && (
          <div className="fixed inset-0 z-40 flex md:hidden">
            <div
              className="fixed inset-0 bg-slate-900/50"
              onClick={() => setMenuOpen(false)}
              aria-hidden="true"
            />
            <aside className="relative z-50 flex w-64 flex-col bg-slate-900 text-slate-100 shadow-xl">
              <div className="flex h-16 items-center justify-between border-b border-slate-800 px-4">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="h-5 w-5 text-teal-400" />
                  <span className="text-sm font-semibold">CareLoop Admin</span>
                </div>
                <button
                  type="button"
                  onClick={() => setMenuOpen(false)}
                  aria-label="Close navigation"
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
              <nav className="flex-1 space-y-1 p-4">
                {navItems.map((item) => {
                  const Icon = item.icon;
                  return (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      end={item.end}
                      onClick={() => setMenuOpen(false)}
                      className={linkClass}
                    >
                      <Icon className="h-4 w-4 shrink-0" />
                      {item.label}
                    </NavLink>
                  );
                })}
              </nav>
            </aside>
          </div>
        )}

        <div className="flex flex-1 flex-col">
          <header className="sticky top-0 z-20 flex h-16 items-center justify-between border-b border-slate-200 bg-white px-4 sm:px-6">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setMenuOpen(true)}
                aria-label="Open navigation"
                className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 md:hidden"
              >
                <Menu className="h-5 w-5" />
              </button>
              <span className="text-sm font-medium text-slate-700">Platform Administration</span>
            </div>
            <div className="flex items-center gap-3">
              <span className="hidden text-sm text-slate-600 sm:inline">{user?.name}</span>
              <button
                type="button"
                onClick={handleLogout}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                <LogOut className="h-3.5 w-3.5" />
                Sign out
              </button>
            </div>
          </header>
          <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6">
            <Outlet />
          </main>
        </div>
      </div>
    </div>
  );
}
