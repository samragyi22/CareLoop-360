// Choosing a day and one of the clinic's open times. Shared by booking a visit and moving one.
import { useState } from 'react';
import type { TimeSlot } from '../services/types';
import { formatClock, formatDay, formatDayTime, formatLongDay } from '../utils/format';
import { EmptyState } from './EmptyState';
import { Button, Field, Input, Spinner } from './ui';

const DAYS_AHEAD = 7;

// The calendar date (YYYY-MM-DD) `offset` days from today, as the clinic's calendar reads it.
function calendarDay(offset: number, timeZone?: string): string {
  const options: Intl.DateTimeFormatOptions = { year: 'numeric', month: 'numeric', day: 'numeric' };
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat('en-GB', { ...options, timeZone }).formatToParts(new Date());
  } catch {
    parts = new Intl.DateTimeFormat('en-GB', options).formatToParts(new Date());
  }
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  return new Date(Date.UTC(get('year'), get('month') - 1, get('day') + offset)).toISOString().slice(0, 10);
}

// Midday on a YYYY-MM-DD day, so the format helpers cannot slip it into the day before or after.
function midday(day: string): Date {
  return new Date(`${day}T12:00:00Z`);
}

function isDay(day: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && !Number.isNaN(midday(day).getTime());
}

export function longDay(day: string): string {
  return isDay(day) ? formatLongDay(midday(day), 'UTC') : day;
}

function shortDay(day: string): string {
  return isDay(day) ? formatDay(midday(day), 'UTC') : day;
}

function dayAfter(day: string): string {
  return new Date(midday(day).getTime() + 86_400_000).toISOString().slice(0, 10);
}

const WEEKDAY = new Intl.DateTimeFormat('en-IN', { weekday: 'short', timeZone: 'UTC' });
const DAY_MONTH = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });

function hourAtClinic(slot: TimeSlot): number {
  try {
    const hour = new Intl.DateTimeFormat('en-GB', {
      hour: 'numeric',
      hourCycle: 'h23',
      timeZone: slot.timezone,
    })
      .formatToParts(new Date(slot.start))
      .find((part) => part.type === 'hour');
    return Number(hour?.value ?? 0);
  } catch {
    return new Date(slot.start).getHours();
  }
}

// "India Standard Time", for the rare patient who is somewhere else than their clinic.
function clockName(at: string, timeZone: string): string {
  try {
    const name = new Intl.DateTimeFormat('en-IN', { timeZone, timeZoneName: 'long' })
      .formatToParts(new Date(at))
      .find((part) => part.type === 'timeZoneName');
    return name?.value ?? '';
  } catch {
    return '';
  }
}

// Says whose clock the times are on, but only when the patient's own clock reads differently.
export function ClinicTimeNote({
  at,
  timeZone,
  className = '',
}: {
  at: string;
  timeZone: string;
  className?: string;
}) {
  if (formatDayTime(at, timeZone) === formatDayTime(at)) return null;
  const name = clockName(at, timeZone);
  return (
    <p className={`text-sm text-ink-3 ${className}`}>
      These are the times at the clinic{name ? ` (${name})` : ''}, not the time where you are now.
    </p>
  );
}

// The next week as a strip of days to tap, with a calendar for anything further out.
export function DayPicker({
  value,
  onChange,
  timeZone,
  wide = false,
}: {
  value: string;
  onChange: (day: string) => void;
  timeZone?: string;
  wide?: boolean;
}) {
  const [calendarOpen, setCalendarOpen] = useState(false);
  const days = Array.from({ length: DAYS_AHEAD }, (_, offset) => calendarDay(offset, timeZone));
  const later = isDay(value) && !days.includes(value);

  const chip = (selected: boolean) =>
    `flex min-h-[4.2rem] flex-col items-center justify-center gap-1 rounded-control border-[1.5px] px-1 py-2 text-center transition-colors ${
      selected ? 'border-brand bg-brand text-white' : 'border-rule-2 bg-sheet text-ink hover:border-brand'
    }`;
  const caption = (selected: boolean) => `label ${selected ? 'text-white/85' : ''}`;

  return (
    <div>
      <div
        role="group"
        aria-label="Day"
        className={`grid grid-cols-4 gap-2 ${wide ? 'lg:grid-cols-8' : ''}`}
      >
        {days.map((day, index) => {
          const selected = day === value;
          return (
            <button
              key={day}
              type="button"
              aria-pressed={selected}
              aria-label={longDay(day)}
              onClick={() => {
                setCalendarOpen(false);
                onChange(day);
              }}
              className={chip(selected)}
            >
              <span className={caption(selected)}>
                {index === 0 ? 'Today' : index === 1 ? 'Tomorrow' : WEEKDAY.format(midday(day))}
              </span>
              <span className="num font-semibold leading-none">{DAY_MONTH.format(midday(day))}</span>
            </button>
          );
        })}
        <button
          type="button"
          aria-pressed={later}
          aria-expanded={calendarOpen || later}
          onClick={() => setCalendarOpen(true)}
          className={chip(later)}
        >
          {later ? (
            <>
              <span className={caption(true)}>{WEEKDAY.format(midday(value))}</span>
              <span className="num font-semibold leading-none">{DAY_MONTH.format(midday(value))}</span>
            </>
          ) : (
            <span className="text-[0.92rem] leading-tight">Another day</span>
          )}
        </button>
      </div>
      {(calendarOpen || later) && (
        <Field label="Another day" className="mt-3 max-w-[15rem]">
          <Input
            type="date"
            min={days[0]}
            value={later ? value : ''}
            onChange={(e) => onChange(e.target.value)}
          />
        </Field>
      )}
    </div>
  );
}

const PARTS_OF_DAY = [
  { label: 'Morning', until: 12 },
  { label: 'Afternoon', until: 17 },
  { label: 'Evening', until: 24 },
];

// The open times on one day: a grid to choose from, or a plain answer when there are none.
export function OpenTimes({
  day,
  doctorName,
  loading,
  slots,
  value,
  onChange,
  onDayChange,
}: {
  day: string;
  doctorName?: string;
  loading: boolean;
  slots: TimeSlot[];
  value: TimeSlot | null;
  onChange: (slot: TimeSlot) => void;
  onDayChange: (day: string) => void;
}) {
  if (loading) return <Spinner label="Looking for open times" />;

  if (slots.length === 0) {
    const next = isDay(day) ? dayAfter(day) : '';
    return (
      <EmptyState
        title={`No open times on ${longDay(day)}`}
        description={`${doctorName ?? 'The doctor'} is either away that day or already full. Another day may have room.`}
        action={
          next ? <Button onClick={() => onDayChange(next)}>Try {shortDay(next)}</Button> : undefined
        }
      />
    );
  }

  let from = 0;
  const groups = PARTS_OF_DAY.map((part) => {
    const start = from;
    from = part.until;
    return {
      label: part.label,
      slots: slots.filter((slot) => {
        const hour = hourAtClinic(slot);
        return hour >= start && hour < part.until;
      }),
    };
  }).filter((group) => group.slots.length > 0);

  return (
    <div className="space-y-4">
      {groups.map((group) => (
        <div key={group.label}>
          <p className="label mb-2">{group.label}</p>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(5.6rem,1fr))] gap-2">
            {group.slots.map((slot) => {
              const selected = value?.start === slot.start;
              return (
                <button
                  key={slot.start}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => onChange(slot)}
                  className={`num rounded-control border-[1.5px] px-2 py-2.5 font-semibold transition-colors ${
                    selected
                      ? 'border-brand bg-brand text-white'
                      : 'border-rule-2 bg-sheet text-ink hover:border-brand hover:text-brand'
                  }`}
                >
                  {formatClock(slot.start, slot.timezone)}
                </button>
              );
            })}
          </div>
        </div>
      ))}
      <ClinicTimeNote at={slots[0].start} timeZone={slots[0].timezone} />
    </div>
  );
}
