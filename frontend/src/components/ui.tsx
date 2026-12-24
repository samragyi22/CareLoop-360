// The small set of parts every CareLoop screen is built from. Their look lives in index.css
// (.btn, .field, .stamp, .sheet, .ledger); these wrappers keep the markup consistent.
import { Loader2 } from 'lucide-react';
import type {
  ButtonHTMLAttributes,
  InputHTMLAttributes,
  ReactNode,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
} from 'react';

export type StampTone = 'good' | 'wait' | 'alert' | 'pen' | 'mute' | 'solid';

export function Stamp({
  children,
  tone = 'mute',
  large = false,
  tilt = false,
  className = '',
}: {
  children: ReactNode;
  tone?: StampTone;
  large?: boolean;
  tilt?: boolean;
  className?: string;
}) {
  return (
    <span
      className={`stamp stamp-${tone} ${large ? 'stamp-lg' : ''} ${tilt ? 'stamp-tilt' : ''} ${className}`}
    >
      {children}
    </span>
  );
}

type ButtonVariant = 'primary' | 'ink' | 'line' | 'danger' | 'quiet';

export function Button({
  variant = 'line',
  small = false,
  loading = false,
  icon,
  children,
  className = '',
  disabled,
  type = 'button',
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  small?: boolean;
  loading?: boolean;
  icon?: ReactNode;
}) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      className={`btn btn-${variant} ${small ? 'btn-sm' : ''} ${className}`}
      {...rest}
    >
      {loading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : icon}
      {children}
    </button>
  );
}

// The heading block at the top of a page: what this page is, and the one thing to do on it.
export function PageHeader({
  eyebrow,
  title,
  lede,
  actions,
}: {
  eyebrow?: string;
  title: ReactNode;
  lede?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="mb-7 flex flex-col gap-4 border-b border-ink pb-5 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        {eyebrow && <p className="label mb-1.5">{eyebrow}</p>}
        <h1 className="title text-[1.9rem] text-ink sm:text-[2.15rem]">{title}</h1>
        {lede && <p className="mt-1.5 max-w-2xl text-ink-2">{lede}</p>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

// A titled sheet of paper. `flush` drops the inner padding for ledgers that run edge to edge.
export function Sheet({
  title,
  note,
  action,
  children,
  flush = false,
  className = '',
}: {
  title?: ReactNode;
  note?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  flush?: boolean;
  className?: string;
}) {
  return (
    <section className={`sheet ${className}`}>
      {(title || action) && (
        <div className="flex items-baseline justify-between gap-3 border-b border-rule px-5 py-3">
          <div className="min-w-0">
            {title && <h2 className="title text-[1.12rem] text-ink">{title}</h2>}
            {note && <p className="mt-0.5 text-sm text-ink-3">{note}</p>}
          </div>
          {action && <div className="shrink-0 text-sm">{action}</div>}
        </div>
      )}
      <div className={flush ? '' : 'p-5'}>{children}</div>
    </section>
  );
}

export function Field({
  label,
  hint,
  error,
  children,
  className = '',
}: {
  label: string;
  hint?: ReactNode;
  error?: string | null;
  children: ReactNode;
  className?: string;
}) {
  return (
    <label className={`block ${className}`}>
      <span className="label mb-1.5 block">{label}</span>
      {children}
      {error ? (
        <span className="mt-1 block text-sm text-signal-deep">{error}</span>
      ) : (
        hint && <span className="mt-1 block text-sm text-ink-3">{hint}</span>
      )}
    </label>
  );
}

export function Input({ className = '', ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={`field ${className}`} {...rest} />;
}

export function Select({ className = '', children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select className={`field ${className}`} {...rest}>
      {children}
    </select>
  );
}

export function Textarea({ className = '', ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={`field ${className}`} {...rest} />;
}

// Underlined tabs, as on the edge of an index card.
export function Tabs<T extends string>({
  value,
  onChange,
  options,
}: {
  value: T;
  onChange: (value: T) => void;
  options: Array<{ value: T; label: string; count?: number }>;
}) {
  return (
    // On a narrow screen the tabs scroll sideways instead of wrapping, which would break the rule.
    <div role="tablist" className="flex gap-x-6 overflow-x-auto border-b border-rule [scrollbar-width:none]">
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(option.value)}
            className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 pb-2 pt-1 text-[0.95rem] transition-colors ${
              active
                ? 'border-ink font-semibold text-ink'
                : 'border-transparent text-ink-3 hover:text-ink'
            }`}
          >
            {option.label}
            {option.count !== undefined && option.count > 0 && (
              <span className={`num text-xs ${active ? 'text-signal-deep' : 'text-ink-3'}`}>
                {option.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

// A figure with its caption. The number is set in the text face, not the display serif, so it
// reads as data rather than decoration.
export function Tally({
  value,
  label,
  note,
  tone = 'plain',
}: {
  value: ReactNode;
  label: string;
  note?: ReactNode;
  tone?: 'plain' | 'alert' | 'good';
}) {
  const color = tone === 'alert' ? 'text-signal-deep' : tone === 'good' ? 'text-leaf' : 'text-ink';
  return (
    <div>
      <p className="label">{label}</p>
      <p className={`mt-0.5 text-[2rem] font-semibold leading-tight tracking-tight ${color}`}>{value}</p>
      {note && <p className="mt-0.5 text-sm text-ink-3">{note}</p>}
    </div>
  );
}

export function Spinner({ label = 'Loading' }: { label?: string }) {
  return (
    <div className="flex items-center gap-2.5 py-10 text-ink-3" role="status">
      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
      <span className="text-sm">{label}…</span>
    </div>
  );
}

export function Notice({
  tone = 'wait',
  children,
}: {
  tone?: 'wait' | 'alert' | 'good' | 'pen';
  children: ReactNode;
}) {
  const styles = {
    wait: 'border-haldi-line bg-haldi-wash text-haldi',
    alert: 'border-signal bg-signal-wash text-signal-deep',
    good: 'border-leaf bg-leaf-wash text-leaf-deep',
    pen: 'border-pen bg-pen-wash text-pen',
  }[tone];
  return <div className={`rounded-[3px] border-l-[3px] px-4 py-3 text-[0.95rem] ${styles}`}>{children}</div>;
}
