// The frame around the clinic desk and the admin office: a solid panel of colour down the left
// (cobalt for a clinic, ink for the admin office), with the current section picked out in white.
import { LogOut, Menu, X, type LucideIcon } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { BrandLogo } from '../components/BrandLogo';
import { useAuth } from '../context/AuthContext';

export interface ShellLink {
  to: string;
  label: string;
  icon: LucideIcon;
  end?: boolean;
  count?: number;
  urgent?: boolean;
}

export interface ShellSection {
  heading?: string;
  links: ShellLink[];
}

type ShellTone = 'clinic' | 'admin';

const PANEL: Record<ShellTone, string> = {
  clinic: 'bg-brand',
  admin: 'bg-ink',
};

function Spine({
  subtitle,
  context,
  sections,
  tone,
  onNavigate,
  footer,
}: {
  subtitle: string;
  context?: ReactNode;
  sections: ShellSection[];
  tone: ShellTone;
  onNavigate?: () => void;
  footer: ReactNode;
}) {
  return (
    <div className={`on-brand flex h-full flex-col text-white ${PANEL[tone]}`}>
      <div className="px-5 pb-5 pt-6">
        <BrandLogo subtitle={subtitle} onPanel />
        {context && <p className="mt-5 font-semibold leading-snug text-white">{context}</p>}
      </div>
      <nav className="flex-1 overflow-y-auto px-3 pb-4" aria-label="Main">
        {sections.map((section, index) => (
          <div key={section.heading ?? index} className={index > 0 ? 'mt-7' : ''}>
            {section.heading && <p className="label mb-1.5 px-3 text-white/70">{section.heading}</p>}
            {section.links.map((link) => (
              <NavLink
                key={link.to}
                to={link.to}
                end={link.end}
                onClick={onNavigate}
                className={({ isActive }) =>
                  `mb-0.5 flex items-center gap-3 rounded-control px-3 py-2.5 leading-tight transition-colors ${
                    isActive
                      ? 'bg-white font-semibold text-ink'
                      : 'font-medium text-white/85 hover:bg-white/12 hover:text-white'
                  }`
                }
              >
                {({ isActive }) => (
                  <>
                    <link.icon
                      className={`h-5 w-5 shrink-0 ${isActive ? 'text-brand' : ''}`}
                      strokeWidth={isActive ? 2.3 : 2}
                      aria-hidden="true"
                    />
                    <span className="min-w-0 flex-1">{link.label}</span>
                    {link.count !== undefined && link.count > 0 && (
                      <span
                        className={`num -my-1 min-w-6 rounded-full px-1.5 text-center text-sm font-semibold leading-6 ${
                          link.urgent
                            ? 'bg-patient text-ink'
                            : isActive
                              ? 'bg-well text-ink-2'
                              : 'bg-white/18 text-white'
                        }`}
                      >
                        {link.count}
                      </span>
                    )}
                  </>
                )}
              </NavLink>
            ))}
          </div>
        ))}
      </nav>
      <div className="px-5 pb-5 pt-4">{footer}</div>
    </div>
  );
}

export function ConsoleShell({
  subtitle,
  context,
  sections,
  tone,
}: {
  subtitle: string;
  context?: ReactNode;
  sections: ShellSection[];
  tone: ShellTone;
}) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [menuOpen, setMenuOpen] = useState(false);

  const signOut = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  const footer = (
    <div className="flex items-center justify-between gap-3">
      <div className="min-w-0">
        <p className="truncate font-semibold leading-tight text-white">{user?.name}</p>
        <p className="label mt-0.5 text-white/70">{tone === 'admin' ? 'Administrator' : 'Clinic staff'}</p>
      </div>
      <button
        type="button"
        onClick={signOut}
        className="-mr-2 flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-2 text-[0.95rem] text-white/85 transition-colors hover:bg-white/12 hover:text-white"
      >
        <LogOut className="h-4 w-4" aria-hidden="true" />
        Sign out
      </button>
    </div>
  );

  return (
    <div className="min-h-screen md:grid md:grid-cols-[16.5rem_1fr]">
      <aside className="sticky top-0 hidden h-screen md:block">
        <Spine subtitle={subtitle} context={context} sections={sections} tone={tone} footer={footer} />
      </aside>

      <header
        className={`on-brand sticky top-0 z-30 flex h-16 items-center justify-between px-4 text-white md:hidden ${PANEL[tone]}`}
      >
        <BrandLogo onPanel />
        <button
          type="button"
          onClick={() => setMenuOpen(true)}
          aria-label="Open menu"
          className="rounded-full p-2.5 hover:bg-white/12"
        >
          <Menu className="h-6 w-6" />
        </button>
      </header>

      {menuOpen && (
        <div className="fixed inset-0 z-40 md:hidden">
          <div className="absolute inset-0 bg-ink/55" onClick={() => setMenuOpen(false)} aria-hidden="true" />
          <div className="on-brand absolute inset-y-0 left-0 w-72 animate-rise">
            <Spine
              subtitle={subtitle}
              context={context}
              sections={sections}
              tone={tone}
              onNavigate={() => setMenuOpen(false)}
              footer={footer}
            />
            <button
              type="button"
              onClick={() => setMenuOpen(false)}
              aria-label="Close menu"
              className="absolute right-3 top-5 rounded-full p-2 text-white hover:bg-white/12"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>
      )}

      <main className="min-w-0 px-4 py-8 sm:px-8 lg:px-10 lg:py-10">
        <div className="mx-auto max-w-[72rem]">
          <Outlet />
        </div>
      </main>
    </div>
  );
}
