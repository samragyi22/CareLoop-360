// The small set of parts every CareLoop screen is built from. Their look lives in index.css
// (.btn, .field, .stamp, .sheet, .ledger, .bubble); these wrappers keep the markup consistent.
import { Check, CircleCheck, Info, Loader2, MessageCircle, TriangleAlert } from 'lucide-react';
import type {
  ButtonHTMLAttributes,
  InputHTMLAttributes,
  ReactNode,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
} from 'react';

export type StampTone = 'good' | 'wait' | 'alert' | 'pen' | 'mute' | 'solid';

// How something stands. `large` is for the one outcome a page is announcing.
export function Stamp({
  children,
  tone = 'mute',
  large = false,
  className = '',
}: {
  children: ReactNode;
  tone?: StampTone;
  large?: boolean;
  className?: string;
}) {
  return (
    <span className={`stamp stamp-${tone} ${large ? 'stamp-lg' : ''} ${className}`}>
      {large && tone === 'good' && <Check className="h-4 w-4" strokeWidth={3} aria-hidden="true" />}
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
    <header className="mb-8 flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        {eyebrow && <p className="label mb-2">{eyebrow}</p>}
        <h1 className="display text-[2.1rem] text-ink sm:text-[2.6rem]">{title}</h1>
        {lede && <p className="mt-3 max-w-2xl text-ink-2">{lede}</p>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

// A titled card. `flush` drops the inner padding for lists and tables that run edge to edge.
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
  const headed = Boolean(title || action);
  return (
    <section className={`sheet overflow-hidden ${className}`}>
      {headed && (
        <div
          className={`flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-5 pb-3.5 pt-4 ${
            flush ? 'border-b border-rule' : ''
          }`}
        >
          <div className="min-w-0">
            {title && <h2 className="title text-[1.2rem] text-ink">{title}</h2>}
            {note && <p className="mt-0.5 text-[0.925rem] text-ink-3">{note}</p>}
          </div>
          {action && <div className="shrink-0 text-[0.95rem]">{action}</div>}
        </div>
      )}
      <div className={flush ? '' : headed ? 'px-5 pb-5 pt-1.5' : 'p-5'}>{children}</div>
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
      <span className="label mb-1.5 block text-ink-2">{label}</span>
      {children}
      {error ? (
        <span className="mt-1.5 block text-sm text-signal-deep">{error}</span>
      ) : (
        hint && <span className="mt-1.5 block text-sm text-ink-3">{hint}</span>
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
    // On a narrow screen the tabs scroll sideways instead of wrapping onto a second row.
    <div role="tablist" className="-mx-1 flex gap-1.5 overflow-x-auto px-1 py-1 [scrollbar-width:none]">
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={(e) => {
              onChange(option.value);
              e.currentTarget.scrollIntoView({ inline: 'center', block: 'nearest' });
            }}
            className={`flex shrink-0 items-center gap-2 whitespace-nowrap rounded-full px-4 py-2 font-semibold leading-tight transition-colors ${
              active ? 'bg-ink text-white' : 'text-ink-2 hover:bg-well hover:text-ink'
            }`}
          >
            {option.label}
            {option.count !== undefined && option.count > 0 && (
              <span
                className={`num min-w-6 rounded-full px-1.5 text-center text-sm leading-6 ${
                  active ? 'bg-patient text-ink' : 'bg-well text-ink-2'
                }`}
              >
                {option.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

// A figure with its caption.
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
  const color = tone === 'alert' ? 'text-signal-deep' : tone === 'good' ? 'text-ok' : 'text-ink';
  return (
    <div>
      <p className="label">{label}</p>
      <p className={`display mt-1.5 text-[2.35rem] ${color}`}>{value}</p>
      {note && <p className="mt-1.5 text-[0.925rem] text-ink-3">{note}</p>}
    </div>
  );
}

// Several figures side by side on one card.
export function TallyRow({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={`sheet grid gap-px overflow-hidden bg-rule [&>*]:bg-sheet [&>*]:px-5 [&>*]:py-4.5 ${className}`}
    >
      {children}
    </div>
  );
}

export function Spinner({ label = 'Loading' }: { label?: string }) {
  return (
    <div className="flex items-center gap-2.5 py-10 text-ink-3" role="status">
      <Loader2 className="h-5 w-5 animate-spin text-brand" aria-hidden="true" />
      <span>{label}…</span>
    </div>
  );
}

const NOTICE = {
  wait: { look: 'bg-wait-wash text-wait', Icon: Info },
  alert: { look: 'bg-signal-wash text-signal-deep', Icon: TriangleAlert },
  good: { look: 'bg-ok-wash text-ok', Icon: CircleCheck },
  pen: { look: 'bg-brand-wash text-brand-deep', Icon: MessageCircle },
};

export function Notice({
  tone = 'wait',
  children,
}: {
  tone?: 'wait' | 'alert' | 'good' | 'pen';
  children: ReactNode;
}) {
  const { look, Icon } = NOTICE[tone];
  return (
    <div className={`flex gap-3 rounded-control px-4 py-3 ${look}`}>
      <Icon className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
      <div className="min-w-0">{children}</div>
    </div>
  );
}

// A few still or moving bars, standing for a voice.
const BAR_HEIGHTS = [38, 72, 100, 58, 84, 46, 92, 64, 34, 78, 52, 96, 42, 70];

export function VoiceBars({ bars = 5, className = '' }: { bars?: number; className?: string }) {
  return (
    <span className={`voice-bars ${className}`} aria-hidden="true">
      {Array.from({ length: bars }, (_, i) => (
        <span
          key={i}
          style={{
            height: `${BAR_HEIGHTS[i % BAR_HEIGHTS.length]}%`,
            animationDelay: `${-((i * 0.37) % 1.1)}s`,
          }}
        />
      ))}
    </span>
  );
}
