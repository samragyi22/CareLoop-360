export function BrandLogo({ subtitle }: { subtitle?: string }) {
  return (
    <div className="flex items-center gap-2.5">
      <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-teal-700 text-white">
        <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none">
          <path
            d="M5 12a7 7 0 0 1 12.1-4.8"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
          />
          <path
            d="M19 12a7 7 0 0 1-12.1 4.8"
            stroke="#99f6e4"
            strokeWidth="2.2"
            strokeLinecap="round"
          />
          <circle cx="12" cy="12" r="2" fill="currentColor" />
        </svg>
      </div>
      <div className="leading-tight">
        <span className="block text-sm font-semibold tracking-tight text-slate-900">
          CareLoop
        </span>
        {subtitle && (
          <span className="block text-[11px] font-medium text-slate-500">{subtitle}</span>
        )}
      </div>
    </div>
  );
}
