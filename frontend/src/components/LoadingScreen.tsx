import { Loader2 } from 'lucide-react';

export function LoadingScreen({ label = 'Loading CareLoop...' }: { label?: string }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
      <div className="flex flex-col items-center gap-3 text-slate-600">
        <Loader2 className="h-7 w-7 animate-spin text-teal-700" />
        <p className="text-sm font-medium">{label}</p>
      </div>
    </div>
  );
}
