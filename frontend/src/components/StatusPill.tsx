export type BadgeTone = 'ok' | 'warn' | 'error' | 'info' | 'neutral';

export function StatusPill({
  label,
  tone = 'neutral',
}: {
  label: string;
  tone?: BadgeTone;
}) {
  const styles: Record<BadgeTone, string> = {
    ok: 'border-emerald-200 bg-emerald-50 text-emerald-700',
    warn: 'border-amber-200 bg-amber-50 text-amber-800',
    error: 'border-red-200 bg-red-50 text-red-700',
    info: 'border-sky-200 bg-sky-50 text-sky-800',
    neutral: 'border-slate-200 bg-slate-100 text-slate-700',
  };

  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium whitespace-nowrap ${styles[tone]}`}
    >
      {label}
    </span>
  );
}

export function getAppointmentStatusTone(status: string): BadgeTone {
  switch (status) {
    case 'CONFIRMED':
    case 'COMPLETED':
      return 'ok';
    case 'REQUESTED':
    case 'PENDING':
      return 'warn';
    case 'RESCHEDULED':
      return 'info';
    case 'CANCELLED':
    case 'REJECTED':
    case 'NO_SHOW':
      return 'error';
    default:
      return 'neutral';
  }
}

export function getConfirmationLabel(confirmationStatus: string): string {
  switch (confirmationStatus) {
    case 'PROVIDER_CONFIRMED':
      return 'Provider confirmed';
    case 'CLINIC_CONFIRMED':
      return 'Clinic confirmed';
    case 'PENDING_PROVIDER':
      return 'Pending provider';
    case 'FAILED':
      return 'Failed';
    default:
      return 'Unconfirmed';
  }
}

export function getVerificationTone(status: string): BadgeTone {
  switch (status) {
    case 'VERIFIED':
      return 'ok';
    case 'PENDING':
      return 'warn';
    case 'REJECTED':
    case 'SUSPENDED':
      return 'error';
    default:
      return 'neutral';
  }
}
