// The mark is the loop itself: a call goes out, care comes back round, and the red dot is the
// follow-up that closes it.
export function BrandMark({ className = 'h-7 w-7', onDark = false }: { className?: string; onDark?: boolean }) {
  return (
    <svg viewBox="0 0 32 32" className={className} fill="none" aria-hidden="true">
      <path
        d="M24.6 9.2A11 11 0 1 0 27 16"
        stroke={onDark ? '#f4f0e6' : '#0b5d3b'}
        strokeWidth="3.2"
        strokeLinecap="round"
      />
      <circle cx="26.2" cy="9.6" r="3.1" fill="#c2401f" />
    </svg>
  );
}

export function BrandLogo({ subtitle, onDark = false }: { subtitle?: string; onDark?: boolean }) {
  return (
    <div className="flex items-center gap-2.5">
      <BrandMark onDark={onDark} />
      <div className="leading-none">
        <span className={`title block text-[1.28rem] ${onDark ? 'text-paper' : 'text-ink'}`}>
          CareLoop
        </span>
        {subtitle && (
          <span className={`label mt-1 block ${onDark ? '!text-paper/60' : ''}`}>{subtitle}</span>
        )}
      </div>
    </div>
  );
}
