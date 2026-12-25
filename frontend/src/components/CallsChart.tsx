// Calls per day, split by who started them. Stacked columns on one axis, a legend, a tooltip that
// lists both series for the day under the pointer, and the same numbers as a table.
import { useEffect, useMemo, useRef, useState } from 'react';

// Each series wears the colour of whoever placed the call: a deeper apricot for patients, cobalt for
// CareLoop. Checked with the dataviz palette validator on white: lightness band, chroma floor,
// colour-blind separation and 3:1 contrast all pass.
const SERIES = [
  { key: 'inbound', label: 'Patients called CareLoop', color: '#e8703a' },
  { key: 'outbound', label: 'CareLoop called for the clinic', color: '#2036d8' },
] as const;

const HEIGHT = 190;
const PAD = { top: 12, right: 8, bottom: 26, left: 30 };
const MAX_BAR = 22;
const GAP = 2;

export interface CallsPoint {
  date: string;
  inbound: number;
  outbound: number;
}

function niceMax(value: number): number {
  if (value <= 4) return 4;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  const step = [1, 2, 4, 5, 10].find((s) => s * magnitude >= value) ?? 10;
  return step * magnitude;
}

function shortDate(date: string): string {
  return new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(
    new Date(`${date}T00:00:00Z`)
  );
}

// A column segment: square at the baseline, rounded only at the top of the stack.
function segmentPath(x: number, y: number, w: number, h: number, roundTop: boolean): string {
  const r = roundTop ? Math.min(4, h, w / 2) : 0;
  return `M${x},${y + h} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h} Z`;
}

export function CallsChart({ series }: { series: CallsPoint[] }) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(640);
  const [active, setActive] = useState<number | null>(null);
  const [asTable, setAsTable] = useState(false);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(280, entry.contentRect.width)));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const total = series.reduce((sum, d) => sum + d.inbound + d.outbound, 0);
  const max = niceMax(Math.max(...series.map((d) => d.inbound + d.outbound), 1));
  const plotW = width - PAD.left - PAD.right;
  const plotH = HEIGHT - PAD.top - PAD.bottom;
  const band = plotW / Math.max(series.length, 1);
  const barW = Math.min(MAX_BAR, band * 0.62);
  const y = (value: number) => PAD.top + plotH - (value / max) * plotH;
  const ticks = useMemo(() => [0, max / 2, max], [max]);
  const labelEvery = Math.ceil(series.length / Math.max(2, Math.floor(plotW / 62)));

  const hovered = active !== null ? series[active] : null;

  return (
    <figure>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <ul className="flex flex-wrap gap-x-5 gap-y-1 text-[0.95rem] text-ink-2">
          {SERIES.map((s) => (
            <li key={s.key} className="flex items-center gap-2">
              <span className="h-3 w-3 rounded-full" style={{ background: s.color }} aria-hidden="true" />
              {s.label}
            </li>
          ))}
        </ul>
        <button type="button" className="link text-[0.95rem]" onClick={() => setAsTable((v) => !v)}>
          {asTable ? 'Show as chart' : 'Show as table'}
        </button>
      </div>

      {asTable ? (
        <div className="max-h-64 overflow-y-auto">
          <table className="ledger">
            <thead>
              <tr>
                <th>Day</th>
                {SERIES.map((s) => (
                  <th key={s.key} className="!text-right">
                    {s.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {series.map((d) => (
                <tr key={d.date}>
                  <td>{shortDate(d.date)}</td>
                  <td className="num text-right">{d.inbound}</td>
                  <td className="num text-right">{d.outbound}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div ref={wrapRef} className="relative" onMouseLeave={() => setActive(null)}>
          <svg width={width} height={HEIGHT} role="img" aria-label={`Calls per day over the last ${series.length} days`}>
            {ticks.map((tick) => (
              <g key={tick}>
                <line
                  x1={PAD.left}
                  x2={width - PAD.right}
                  y1={y(tick) + 0.5}
                  y2={y(tick) + 0.5}
                  stroke={tick === 0 ? 'var(--color-rule-2)' : 'var(--color-rule)'}
                  strokeWidth={1}
                />
                <text x={PAD.left - 8} y={y(tick) + 4} textAnchor="end" fontSize="12" fill="var(--color-ink-3)" className="num">
                  {tick}
                </text>
              </g>
            ))}

            {series.map((d, i) => {
              const cx = PAD.left + band * i + band / 2;
              const x = cx - barW / 2;
              const inboundH = (d.inbound / max) * plotH;
              const outboundH = (d.outbound / max) * plotH;
              const gap = d.inbound > 0 && d.outbound > 0 ? GAP : 0;
              const dim = active !== null && active !== i;
              return (
                <g key={d.date} opacity={dim ? 0.45 : 1}>
                  {d.inbound > 0 && (
                    <path
                      d={segmentPath(x, y(d.inbound), barW, inboundH, d.outbound === 0)}
                      fill={SERIES[0].color}
                    />
                  )}
                  {d.outbound > 0 && (
                    <path
                      d={segmentPath(x, y(d.inbound + d.outbound), barW, Math.max(outboundH - gap, 1), true)}
                      fill={SERIES[1].color}
                    />
                  )}
                  {i % labelEvery === 0 && (
                    <text x={cx} y={HEIGHT - 8} textAnchor="middle" fontSize="12" fill="var(--color-ink-3)">
                      {shortDate(d.date)}
                    </text>
                  )}
                  {/* The whole band is the target, so a thin column is still easy to point at. */}
                  <rect
                    x={PAD.left + band * i}
                    y={PAD.top}
                    width={band}
                    height={plotH}
                    fill="transparent"
                    tabIndex={0}
                    aria-label={`${shortDate(d.date)}: ${d.inbound} from patients, ${d.outbound} for the clinic`}
                    onMouseEnter={() => setActive(i)}
                    onFocus={() => setActive(i)}
                    onBlur={() => setActive(null)}
                    style={{ outline: 'none' }}
                  />
                </g>
              );
            })}
          </svg>

          {total === 0 && (
            <p className="pointer-events-none absolute inset-x-0 top-[38%] text-center text-sm text-ink-3">
              No calls in this period yet.
            </p>
          )}

          {hovered && active !== null && (
            <div
              className="sheet sheet-raised pointer-events-none absolute top-1 z-10 w-56 !rounded-control px-4 py-3 text-[0.95rem]"
              style={{
                left: Math.min(Math.max(PAD.left + band * active + band / 2 - 112, 0), width - 224),
              }}
            >
              <p className="label">{shortDate(hovered.date)}</p>
              {SERIES.map((s) => (
                <p key={s.key} className="mt-1 flex items-baseline gap-2">
                  <span className="h-3 w-3 shrink-0 self-center rounded-full" style={{ background: s.color }} aria-hidden="true" />
                  <span className="num font-semibold text-ink">{hovered[s.key]}</span>
                  <span className="text-ink-3">{s.key === 'inbound' ? 'from patients' : 'for the clinic'}</span>
                </p>
              ))}
            </div>
          )}
        </div>
      )}
    </figure>
  );
}
