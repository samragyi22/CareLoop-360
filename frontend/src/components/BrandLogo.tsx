// The mark is the loop itself: a call goes out, care comes back round, and the dot is the
// follow-up that closes it. The ring takes the text colour, so it can also be used very large.
export function BrandMark({
  className = 'h-8 w-8 text-brand',
  dot = 'fill-patient',
}: {
  className?: string;
  dot?: string;
}) {
  return (
    <svg viewBox="0 0 32 32" className={className} fill="none" aria-hidden="true">
      <path
        d="M18.04 6.31A10.5 10.5 0 1 0 25.94 17.6"
        stroke="currentColor"
        strokeWidth="5"
        strokeLinecap="round"
      />
      <circle cx="24.9" cy="9.9" r="3.2" className={dot} />
    </svg>
  );
}

// `onPanel` is for coloured panels, where the ring and the name are white.
export function BrandLogo({ subtitle, onPanel = false }: { subtitle?: string; onPanel?: boolean }) {
  return (
    <div className="flex items-center gap-2">
      <BrandMark className={`h-9 w-9 shrink-0 ${onPanel ? 'text-white' : 'text-brand'}`} />
      <div>
        <span
          className={`display block text-[1.4rem] !leading-none ${onPanel ? 'text-white' : 'text-ink'}`}
        >
          CareLoop
        </span>
        {subtitle && (
          <span className={`label mt-1 block !leading-none ${onPanel ? 'text-white/75' : ''}`}>{subtitle}</span>
        )}
      </div>
    </div>
  );
}
