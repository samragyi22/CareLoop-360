export function getBrowserTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
}

// Milliseconds that `timeZone` is ahead of UTC at the given instant.
function getOffsetMs(instant: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  }).formatToParts(new Date(instant));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return (
    Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second')) -
    instant
  );
}

// True when two zone names keep the same clock right now ("Asia/Calcutta" and "Asia/Kolkata" are
// one place under two names).
export function sameClock(a: string, b: string): boolean {
  try {
    const now = Date.now();
    return getOffsetMs(now, a) === getOffsetMs(now, b);
  } catch {
    return a === b;
  }
}

// Converts a <input type="datetime-local"> value, read as wall-clock time in `timeZone`, to UTC.
// Throws a RangeError when the timezone or date is not valid.
export function zonedInputToIso(value: string, timeZone: string): string {
  const wallClock = Date.parse(`${value}Z`);
  const firstGuess = wallClock - getOffsetMs(wallClock, timeZone);
  return new Date(wallClock - getOffsetMs(firstGuess, timeZone)).toISOString();
}
