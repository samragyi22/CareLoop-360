// The frame around the clinic desk and the admin office: a dark spine like the cloth binding of a
// register, with the current section cut through to the page as an index tab.
import { LogOut, Menu, X } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { BrandLogo } from '../components/BrandLogo';
import { useAuth } from '../context/AuthContext';

export interface ShellLink {
  to: string;
  label: string;
  end?: boolean;
  count?: number;
  urgent?: boolean;
}

export interface ShellSection {
  heading?: string;
  links: ShellLink[];
}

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
  tone: 'clinic' | 'admin';
  onNavigate?: () => void;
  footer: ReactNode;
}) {
  return (
    <div className={`flex h-full flex-col text-paper ${tone === 'admin' ? 'bg-ink' : 'bg-spine'}`}>
      <div className="px-5 pb-4 pt-5">
        <BrandLogo subtitle={subtitle} onDark />
        {context && <div className="mt-4 border-t border-paper/15 pt-3 text-sm text-paper/80">{context}</div>}
      </div>
      <nav className="flex-1 overflow-y-auto pb-4 pl-3">
        {sections.map((section, index) => (
          <div key={section.heading ?? index} className={index > 0 ? 'mt-5' : ''}>
            {section.heading && <p className="label mb-1.5 pl-3 !text-paper/45">{section.heading}</p>}
            {section.links.map((link) => (
              <NavLink
                key={link.to}
                to={link.to}
                end={link.end}
                onClick={onNavigate}
                className={({ isActive }) =>
                  `flex items-center justify-between rounded-l-[3px] py-2 pl-3 pr-4 text-[0.97rem] transition-colors ${
                    isActive
                      ? 'bg-paper font-semibold text-ink'
                      : 'text-paper/75 hover:bg-paper/10 hover:text-paper'
                  }`
                }
              >
                {({ isActive }) => (
                  <>
                    <span>{link.label}</span>
                    {link.count !== undefined && link.count > 0 && (
                      <span
                        className={`num rounded-[2px] px-1.5 text-xs leading-5 ${
                          link.urgent
                            ? 'bg-signal text-sheet'
                            : isActive
                              ? 'bg-ink text-paper'
                              : 'bg-paper/20 text-paper'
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
      <div className="border-t border-paper/15 px-5 py-4">{footer}</div>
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
  tone: 'clinic' | 'admin';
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
        <p className="truncate text-[0.95rem] text-paper">{user?.name}</p>
        <p className="label !text-paper/50">{tone === 'admin' ? 'Administrator' : 'Clinic staff'}</p>
      </div>
      <button
        type="button"
        onClick={signOut}
        className="flex items-center gap-1.5 rounded-[3px] px-2 py-1.5 text-sm text-paper/75 hover:bg-paper/10 hover:text-paper"
      >
        <LogOut className="h-4 w-4" aria-hidden="true" />
        Sign out
      </button>
    </div>
  );

  return (
    <div className="min-h-screen md:grid md:grid-cols-[15rem_1fr]">
      <aside className="sticky top-0 hidden h-screen md:block">
        <Spine subtitle={subtitle} context={context} sections={sections} tone={tone} footer={footer} />
      </aside>

      <header
        className={`sticky top-0 z-30 flex h-14 items-center justify-between px-4 text-paper md:hidden ${
          tone === 'admin' ? 'bg-ink' : 'bg-spine'
        }`}
      >
        <BrandLogo onDark />
        <button
          type="button"
          onClick={() => setMenuOpen(true)}
          aria-label="Open menu"
          className="rounded-[3px] p-2 hover:bg-paper/10"
        >
          <Menu className="h-5 w-5" />
        </button>
      </header>

      {menuOpen && (
        <div className="fixed inset-0 z-40 md:hidden">
          <div className="absolute inset-0 bg-ink/50" onClick={() => setMenuOpen(false)} aria-hidden="true" />
          <div className="absolute inset-y-0 left-0 w-64 animate-rise">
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
              className="absolute right-2 top-3 rounded-[3px] p-2 text-paper hover:bg-paper/10"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>
      )}

      <main className="min-w-0 px-4 py-7 sm:px-8 lg:px-10">
        <div className="mx-auto max-w-[70rem]">
          <Outlet />
        </div>
      </main>
    </div>
  );
}
