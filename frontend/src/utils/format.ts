// Dates and times as a clinic writes them: "Thu 24 Dec", "9:30 am", "Today".

function inZone(iso: string | Date, timeZone: string | undefined, options: Intl.DateTimeFormatOptions) {
  const date = typeof iso === 'string' ? new Date(iso) : iso;
  try {
    return new Intl.DateTimeFormat('en-IN', { ...options, timeZone }).format(date);
  } catch {
    return new Intl.DateTimeFormat('en-IN', options).format(date);
  }
}

export function formatClock(iso: string | Date, timeZone?: string): string {
  return inZone(iso, timeZone, { hour: 'numeric', minute: '2-digit', hour12: true }).toLowerCase();
}

// The year is added only when it is not this year, so recent dates stay short.
export function formatDay(iso: string | Date, timeZone?: string): string {
  const date = typeof iso === 'string' ? new Date(iso) : iso;
  const otherYear = date.getFullYear() !== new Date().getFullYear();
  return inZone(date, timeZone, {
    weekday: otherYear ? undefined : 'short',
    day: 'numeric',
    month: 'short',
    year: otherYear ? 'numeric' : undefined,
  });
}

export function formatLongDay(iso: string | Date, timeZone?: string): string {
  return inZone(iso, timeZone, { weekday: 'long', day: 'numeric', month: 'long' });
}

export function formatDayTime(iso: string | Date, timeZone?: string): string {
  return `${formatDay(iso, timeZone)}, ${formatClock(iso, timeZone)}`;
}

function dayKey(date: Date, timeZone?: string): string {
  return inZone(date, timeZone, { year: 'numeric', month: '2-digit', day: '2-digit' });
}

// "Today", "Tomorrow", "Yesterday", or the short date.
export function formatRelativeDay(iso: string | Date, timeZone?: string): string {
  const date = typeof iso === 'string' ? new Date(iso) : iso;
  const now = new Date();
  const key = dayKey(date, timeZone);
  if (key === dayKey(now, timeZone)) return 'Today';
  if (key === dayKey(new Date(now.getTime() + 86_400_000), timeZone)) return 'Tomorrow';
  if (key === dayKey(new Date(now.getTime() - 86_400_000), timeZone)) return 'Yesterday';
  return formatDay(date, timeZone);
}

// "5 min ago", "3 hr ago", then the date.
export function formatAgo(iso: string | Date): string {
  const date = typeof iso === 'string' ? new Date(iso) : iso;
  const minutes = Math.round((Date.now() - date.getTime()) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hr ago`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days} ${days === 1 ? 'day' : 'days'} ago`;
  return formatDay(date);
}

export function formatDuration(ms: number | null | undefined): string {
  if (!ms || ms < 0) return '—';
  const totalSeconds = Math.round(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes === 0) return `${seconds}s`;
  if (minutes < 60) return `${minutes}m ${String(seconds).padStart(2, '0')}s`;
  const hours = Math.floor(minutes / 60);
  return `${hours}h ${minutes % 60}m`;
}

export function formatPercent(ratio: number | null | undefined): string {
  if (ratio === null || ratio === undefined || Number.isNaN(ratio)) return '—';
  return `${Math.round(ratio * 100)}%`;
}

export function initials(name: string): string {
  return name
    .replace(/^dr\.?\s+/i, '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
}
