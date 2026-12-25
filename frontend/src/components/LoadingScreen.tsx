import { BrandMark } from './BrandLogo';

export function LoadingScreen({ label = 'Opening CareLoop' }: { label?: string }) {
  return (
    <div className="flex min-h-screen items-center justify-center px-4">
      <div className="flex items-center gap-3 text-ink-2" role="status">
        <BrandMark className="h-9 w-9 animate-spin text-brand [animation-duration:2.4s]" />
        <p>{label}…</p>
      </div>
    </div>
  );
}
