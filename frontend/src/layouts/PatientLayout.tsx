import { LogOut } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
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
  const { pathname } = useLocation();
  const phoneNav = useRef<HTMLElement | null>(null);

  // On a phone the menu is wider than the screen: keep the current page's name in sight.
  useEffect(() => {
    const nav = phoneNav.current;
    const current = nav?.querySelector<HTMLElement>('[aria-current="page"]');
    if (nav && current) nav.scrollLeft = current.offsetLeft - (nav.clientWidth - current.offsetWidth) / 2;
  }, [pathname]);

  const signOut = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  const linkClass = ({ isActive }: { isActive: boolean }) =>
    `whitespace-nowrap rounded-full px-4 py-2 leading-tight transition-colors ${
      isActive ? 'bg-brand-wash font-semibold text-brand' : 'font-medium text-ink-2 hover:bg-well hover:text-ink'
    }`;

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-30 border-b border-rule bg-sheet">
        <div className="mx-auto flex h-[4.5rem] max-w-[72rem] items-center justify-between gap-6 px-4 sm:px-6">
          <Link to="/patient" aria-label="CareLoop home">
            <BrandLogo />
          </Link>
          <nav className="hidden items-center gap-1 lg:flex" aria-label="Main">
            {links.map((link) => (
              <NavLink key={link.to} to={link.to} end={link.end} className={linkClass}>
                {link.label}
              </NavLink>
            ))}
          </nav>
          <div className="flex items-center gap-2">
            <span className="hidden font-semibold text-ink sm:inline">{user?.name}</span>
            <button
              type="button"
              onClick={signOut}
              className="flex items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-2 text-[0.95rem] text-ink-2 transition-colors hover:bg-well hover:text-ink"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
              Sign out
            </button>
          </div>
        </div>
        <nav
          ref={phoneNav}
          className="flex gap-1 overflow-x-auto px-3 pb-2.5 [scrollbar-width:none] lg:hidden"
          aria-label="Main"
        >
          {links.map((link) => (
            <NavLink key={link.to} to={link.to} end={link.end} className={linkClass}>
              {link.label}
            </NavLink>
          ))}
        </nav>
      </header>
      <main className="mx-auto max-w-[72rem] px-4 py-8 sm:px-6 lg:py-10">
        <Outlet />
      </main>
    </div>
  );
}
