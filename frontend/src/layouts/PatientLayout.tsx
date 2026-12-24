import { LogOut } from 'lucide-react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import { BrandLogo } from '../components/BrandLogo';
import { useAuth } from '../context/AuthContext';

const links = [
  { to: '/patient', label: 'Home', end: true },
  { to: '/patient/appointments', label: 'Appointments' },
  { to: '/patient/book', label: 'Book a visit' },
  { to: '/patient/messages', label: 'From my clinic' },
  { to: '/patient/profile', label: 'My details' },
];

export function PatientLayout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  const signOut = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  const linkClass = ({ isActive }: { isActive: boolean }) =>
    `whitespace-nowrap border-b-2 py-1.5 text-[0.97rem] transition-colors ${
      isActive ? 'border-ink font-semibold text-ink' : 'border-transparent text-ink-2 hover:text-ink'
    }`;

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-30 border-b border-ink bg-paper/95 backdrop-blur-sm">
        <div className="mx-auto flex h-16 max-w-[68rem] items-center justify-between gap-6 px-4 sm:px-6">
          <Link to="/patient" aria-label="CareLoop home">
            <BrandLogo />
          </Link>
          <nav className="hidden items-center gap-7 md:flex" aria-label="Main">
            {links.map((link) => (
              <NavLink key={link.to} to={link.to} end={link.end} className={linkClass}>
                {link.label}
              </NavLink>
            ))}
          </nav>
          <div className="flex items-center gap-3">
            <span className="hidden text-[0.95rem] text-ink-2 sm:inline">{user?.name}</span>
            <button
              type="button"
              onClick={signOut}
              className="flex items-center gap-1.5 rounded-[3px] px-2 py-1.5 text-sm text-ink-2 hover:bg-well hover:text-ink"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
              Sign out
            </button>
          </div>
        </div>
        <nav
          className="flex gap-6 overflow-x-auto border-t border-rule px-4 md:hidden"
          aria-label="Main"
        >
          {links.map((link) => (
            <NavLink key={link.to} to={link.to} end={link.end} className={linkClass}>
              {link.label}
            </NavLink>
          ))}
        </nav>
      </header>
      <main className="mx-auto max-w-[68rem] px-4 py-8 sm:px-6">
        <Outlet />
      </main>
    </div>
  );
}
