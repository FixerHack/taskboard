// SVG-графіки без бібліотек: тонкі марки, 4px заокруглені кінці, 2px проміжки між сегментами,
// hover-підказки, клік по сегменту, перемикач «таблиця», експорт PNG.
// Кольори — CSS-змінні валідованої палітри (--series-N), окремо підібрані для темної теми.
import type { ComponentChildren } from 'preact';
import { useRef, useState } from 'preact/hooks';
import { t } from '../i18n';

export const SERIES = (i: number) => `var(--series-${(i % 8) + 1})`;

// ---- Каркас ----------------------------------------------------------------
export interface LegendItem {
  label: string;
  color: string;
  dashed?: boolean;
}

export function ChartFrame({
  title,
  subtitle,
  legend,
  table,
  children,
  wide,
}: {
  title: string;
  subtitle?: string;
  legend?: LegendItem[];
  table?: { head: string[]; rows: (string | number)[][] };
  children: ComponentChildren;
  wide?: boolean;
}) {
  const [showTable, setShowTable] = useState(false);
  const ref = useRef<HTMLElement>(null);
  return (
    <section class={`chart ${wide ? 'chart--wide' : ''}`} ref={ref} aria-label={title}>
      <header class="chart__head">
        <div>
          <h3>{title}</h3>
          {subtitle && <p class="chart__sub">{subtitle}</p>}
        </div>
        <div class="chart__actions">
          {table && (
            <button
              class="btn btn--sm btn--ghost"
              aria-pressed={showTable}
              onClick={() => setShowTable(!showTable)}
            >
              {showTable ? t('chart.showChart') : t('chart.showTable')}
            </button>
          )}
          <button
            class="btn btn--sm btn--ghost"
            onClick={() => ref.current && void exportPng(ref.current, title)}
            title={t('chart.png')}
          >
            PNG
          </button>
        </div>
      </header>
      {legend && legend.length > 1 && (
        <ul class="legend">
          {legend.map((l) => (
            <li key={l.label}>
              <span
                class={`legend__swatch ${l.dashed ? 'is-dashed' : ''}`}
                style={{ background: l.dashed ? 'transparent' : l.color, borderColor: l.color }}
              />
              {l.label}
            </li>
          ))}
        </ul>
      )}
      {showTable && table ? (
        <DataTable head={table.head} rows={table.rows} />
      ) : (
        <div class="chart__body">{children}</div>
      )}
    </section>
  );
}

function DataTable({ head, rows }: { head: string[]; rows: (string | number)[][] }) {
  return (
    <div class="scroll-x">
      <table class="simple-table small">
        <thead>
          <tr>
            {head.map((h) => (
              <th key={h}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              {r.map((c, j) => (
                <td key={j}>{typeof c === 'number' ? Math.round(c * 10) / 10 : c}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** PNG: SVG з підставленими обчисленими кольорами → canvas. */
async function exportPng(root: HTMLElement, name: string): Promise<void> {
  const svg = root.querySelector('svg');
  if (!svg) return;
  const clone = svg.cloneNode(true) as SVGSVGElement;
  const src = [svg, ...svg.querySelectorAll('*')];
  const dst = [clone, ...clone.querySelectorAll('*')];
  src.forEach((el, i) => {
    const cs = getComputedStyle(el);
    const d = dst[i] as SVGElement;
    for (const prop of [
      'fill',
      'stroke',
      'stroke-width',
      'stroke-dasharray',
      'opacity',
      'font-size',
      'font-family',
      'font-weight',
    ]) {
      d.style.setProperty(prop, cs.getPropertyValue(prop));
    }
  });
  const box = svg.getBoundingClientRect();
  const scale = 2;
  clone.setAttribute('width', String(box.width));
  clone.setAttribute('height', String(box.height));
  const xml = new XMLSerializer().serializeToString(clone);
  const img = new Image();
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(xml);
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = box.width * scale;
  canvas.height = box.height * scale;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = getComputedStyle(root).getPropertyValue('--viz-surface') || '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.scale(scale, scale);
  ctx.drawImage(img, 0, 0, box.width, box.height);
  canvas.toBlob((b) => {
    if (!b) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(b);
    a.download = `${name.replace(/[^\p{L}\p{N}]+/gu, '-').toLowerCase()}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
}

// ---- Підказка --------------------------------------------------------------
interface Tip {
  x: number;
  y: number;
  content: ComponentChildren;
}

function useTip() {
  const [tip, setTip] = useState<Tip | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const show = (e: MouseEvent | FocusEvent, content: ComponentChildren) => {
    const r = wrap.current?.getBoundingClientRect();
    if (!r) return;
    let x: number;
    let y: number;
    if ('clientX' in e) {
      x = e.clientX - r.left;
      y = e.clientY - r.top;
    } else {
      const b = (e.target as Element).getBoundingClientRect();
      x = b.left + b.width / 2 - r.left;
      y = b.top - r.top;
    }
    setTip({ x, y, content });
  };
  const hide = () => setTip(null);
  const node = tip && (
    <div
      class="tooltip"
      role="tooltip"
      style={{
        left: `${Math.min(tip.x + 12, (wrap.current?.clientWidth ?? 400) - 180)}px`,
        top: `${tip.y + 12}px`,
      }}
    >
      {tip.content}
    </div>
  );
  return { wrap, show, hide, node };
}

function niceMax(v: number): number {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  const n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
}

const fmtN = (n: number) =>
  Math.abs(n) >= 100 ? Math.round(n).toString() : (Math.round(n * 10) / 10).toString();

/** Прямокутник із заокругленим лише «кінцем даних». */
function barPath(x: number, y: number, w: number, h: number, end: 'top' | 'right' | 'none', r = 4): string {
  if (w <= 0 || h <= 0) return '';
  if (end === 'none') return `M${x},${y}h${w}v${h}h${-w}z`;
  if (end === 'top') {
    const rr = Math.min(r, w / 2, h);
    return `M${x},${y + h}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h}z`;
  }
  const rr = Math.min(r, h / 2, w);
  return `M${x},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h - rr}Q${x + w},${y + h} ${x + w - rr},${y + h}H${x}z`;
}

// ---- Donut -----------------------------------------------------------------
export interface Slice {
  key: string;
  label: string;
  value: number;
  color: string;
}

export function Donut({
  slices,
  center,
  centerLabel,
  onPick,
}: {
  slices: Slice[];
  center: string;
  centerLabel: string;
  onPick?: (key: string) => void;
}) {
  const { wrap, show, hide, node } = useTip();
  const total = slices.reduce((a, s) => a + s.value, 0);
  const R = 80;
  const r = 56;
  let a0 = -Math.PI / 2;
  const gap = total > 0 && slices.filter((s) => s.value > 0).length > 1 ? 0.025 : 0;
  return (
    <div class="viz" ref={wrap}>
      <svg viewBox="0 0 200 200" class="donut" role="img" aria-label={`${centerLabel}: ${center}`}>
        {total === 0 && (
          <circle
            cx="100"
            cy="100"
            r={(R + r) / 2}
            fill="none"
            stroke="var(--viz-grid)"
            stroke-width={R - r}
          />
        )}
        {slices.map((s) => {
          if (s.value <= 0) return null;
          const a = (s.value / total) * Math.PI * 2;
          const start = a0 + gap / 2;
          const end = a0 + a - gap / 2;
          a0 += a;
          const large = end - start > Math.PI ? 1 : 0;
          const p = (rad: number, ang: number) => `${100 + rad * Math.cos(ang)},${100 + rad * Math.sin(ang)}`;
          const d =
            a >= Math.PI * 2 - 0.001
              ? `M${p(R, 0)}A${R},${R} 0 1 1 ${p(R, Math.PI)}A${R},${R} 0 1 1 ${p(R, 0)}M${p(r, 0)}A${r},${r} 0 1 0 ${p(r, Math.PI)}A${r},${r} 0 1 0 ${p(r, 0)}`
              : `M${p(R, start)}A${R},${R} 0 ${large} 1 ${p(R, end)}L${p(r, end)}A${r},${r} 0 ${large} 0 ${p(r, start)}z`;
          const tip = (
            <>
              <strong>{s.label}</strong>
              <div>
                {s.value} · {Math.round((s.value / total) * 100)}%
              </div>
            </>
          );
          return (
            <path
              key={s.key}
              d={d}
              fill={s.color}
              fill-rule="evenodd"
              class={onPick ? 'clickable' : ''}
              tabIndex={onPick ? 0 : undefined}
              role={onPick ? 'button' : undefined}
              aria-label={`${s.label}: ${s.value}`}
              onMouseMove={(e) => show(e, tip)}
              onMouseLeave={hide}
              onFocus={(e) => show(e, tip)}
              onBlur={hide}
              onClick={() => onPick?.(s.key)}
              onKeyDown={(e) => e.key === 'Enter' && onPick?.(s.key)}
            />
          );
        })}
        <text x="100" y="98" text-anchor="middle" class="viz-hero">
          {center}
        </text>
        <text x="100" y="120" text-anchor="middle" class="viz-label">
          {centerLabel}
        </text>
      </svg>
      {node}
    </div>
  );
}

// ---- Горизонтальні stacked bars (навантаження) -----------------------------
export interface HRow {
  key: string;
  label: string;
  segments: { label: string; value: number; color: string }[];
  marker?: number; // ємність
  note?: ComponentChildren;
}

export function HStackBars({
  rows,
  unit,
  onPick,
}: {
  rows: HRow[];
  unit: string;
  onPick?: (key: string) => void;
}) {
  const { wrap, show, hide, node } = useTip();
  const W = 640;
  const LABEL = 120;
  const NOTE = 92;
  const ROW = 30;
  const BAR = 14;
  const max = niceMax(
    Math.max(
      1,
      ...rows.map((r) =>
        Math.max(
          r.segments.reduce((a, s) => a + s.value, 0),
          r.marker ?? 0,
        ),
      ),
    ),
  );
  const plotW = W - LABEL - NOTE;
  const x = (v: number) => LABEL + (v / max) * plotW;
  const H = rows.length * ROW + 24;
  return (
    <div class="viz" ref={wrap}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={t('chart.workload')}>
        {[0, 0.25, 0.5, 0.75, 1].map((k) => (
          <g key={k}>
            <line x1={x(max * k)} x2={x(max * k)} y1={0} y2={H - 20} class="viz-grid" />
            <text x={x(max * k)} y={H - 6} text-anchor="middle" class="viz-tick">
              {fmtN(max * k)}
              {k === 1 ? ` ${unit}` : ''}
            </text>
          </g>
        ))}
        {rows.map((r, i) => {
          const y = i * ROW + (ROW - BAR) / 2;
          let acc = 0;
          const nonzero = r.segments.filter((s) => s.value > 0);
          const total = nonzero.reduce((a, s) => a + s.value, 0);
          return (
            <g key={r.key} class={onPick ? 'clickable' : ''} onClick={() => onPick?.(r.key)}>
              <text x={LABEL - 8} y={y + BAR / 2 + 4} text-anchor="end" class="viz-label">
                {r.label.length > 16 ? r.label.slice(0, 15) + '…' : r.label}
              </text>
              <rect x={LABEL} y={i * ROW} width={plotW} height={ROW} fill="transparent" />
              {nonzero.map((s, j) => {
                const x0 = x(acc) + (j > 0 ? 1 : 0);
                acc += s.value;
                const x1 = x(acc) - (j < nonzero.length - 1 ? 1 : 0);
                const tip = (
                  <>
                    <strong>{r.label}</strong>
                    <div>
                      {s.label}: {fmtN(s.value)} {unit}
                    </div>
                    <div class="muted">
                      Σ {fmtN(total)} {unit}
                      {r.marker ? ` / ${fmtN(r.marker)}` : ''}
                    </div>
                  </>
                );
                return (
                  <path
                    key={s.label}
                    d={barPath(x0, y, Math.max(0, x1 - x0), BAR, j === nonzero.length - 1 ? 'right' : 'none')}
                    fill={s.color}
                    tabIndex={0}
                    aria-label={`${r.label} — ${s.label}: ${fmtN(s.value)} ${unit}`}
                    onMouseMove={(e) => show(e, tip)}
                    onMouseLeave={hide}
                    onFocus={(e) => show(e, tip)}
                    onBlur={hide}
                  />
                );
              })}
              {r.marker !== undefined && r.marker > 0 && (
                <line x1={x(r.marker)} x2={x(r.marker)} y1={y - 4} y2={y + BAR + 4} class="viz-marker" />
              )}
              <foreignObject x={W - NOTE + 6} y={i * ROW + 4} width={NOTE - 6} height={ROW - 8}>
                <div class="viz-note">{r.note}</div>
              </foreignObject>
            </g>
          );
        })}
      </svg>
      {node}
    </div>
  );
}

// ---- Вертикальні бари (+ опційна лінія середнього) --------------------------
export interface VBar {
  key: string;
  label: string;
  values: number[];
}

export function VBars({
  bars,
  series,
  line,
  unit,
  onPick,
}: {
  bars: VBar[];
  series: { label: string; color: string }[];
  line?: { label: string; values: number[] };
  unit?: string;
  onPick?: (key: string) => void;
}) {
  const { wrap, show, hide, node } = useTip();
  const W = 640;
  const H = 220;
  const L = 36;
  const B = 24;
  const T = 8;
  const max = niceMax(Math.max(1, ...bars.flatMap((b) => b.values), ...(line?.values ?? [])));
  const n = Math.max(1, bars.length);
  const slot = (W - L) / n;
  const groupW = Math.min(slot * 0.7, 18 * series.length + 2 * (series.length - 1));
  const barW = (groupW - 2 * (series.length - 1)) / series.length;
  const y = (v: number) => T + (H - T - B) * (1 - v / max);
  const labelEvery = Math.ceil(n / 12);
  return (
    <div class="viz" ref={wrap}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={series.map((s) => s.label).join(', ')}>
        {[0, 0.5, 1].map((k) => (
          <g key={k}>
            <line x1={L} x2={W} y1={y(max * k)} y2={y(max * k)} class="viz-grid" />
            <text x={L - 6} y={y(max * k) + 4} text-anchor="end" class="viz-tick">
              {fmtN(max * k)}
            </text>
          </g>
        ))}
        {bars.map((b, i) => {
          const gx = L + i * slot + (slot - groupW) / 2;
          const tip = (
            <>
              <strong>{b.label}</strong>
              {series.map((s, j) => (
                <div key={s.label}>
                  <span class="legend__swatch" style={{ background: s.color }} /> {s.label}:{' '}
                  {fmtN(b.values[j] ?? 0)} {unit ?? ''}
                </div>
              ))}
              {line && (
                <div class="muted">
                  {line.label}: {fmtN(line.values[i] ?? 0)}
                </div>
              )}
            </>
          );
          return (
            <g
              key={b.key}
              class={onPick ? 'clickable' : ''}
              onClick={() => onPick?.(b.key)}
              onMouseMove={(e) => show(e, tip)}
              onMouseLeave={hide}
            >
              <rect x={L + i * slot} y={T} width={slot} height={H - T - B} fill="transparent" />
              {b.values.map((v, j) => (
                <path
                  key={j}
                  d={barPath(gx + j * (barW + 2), y(v), barW, y(0) - y(v), 'top')}
                  fill={series[j]?.color}
                  tabIndex={j === 0 ? 0 : -1}
                  aria-label={`${b.label}: ${fmtN(v)}`}
                  onFocus={(e) => show(e, tip)}
                  onBlur={hide}
                />
              ))}
              {i % labelEvery === 0 && (
                <text x={L + i * slot + slot / 2} y={H - 6} text-anchor="middle" class="viz-tick">
                  {b.label}
                </text>
              )}
            </g>
          );
        })}
        {line && line.values.length > 1 && (
          <polyline
            points={line.values.map((v, i) => `${L + i * slot + slot / 2},${y(v)}`).join(' ')}
            fill="none"
            class="viz-line viz-line--neutral"
            pointer-events="none"
          />
        )}
        <line x1={L} x2={W} y1={y(0)} y2={y(0)} class="viz-axis" />
      </svg>
      {node}
    </div>
  );
}

// ---- Лінії / stacked area з crosshair --------------------------------------
export interface LineSeries {
  label: string;
  color: string;
  values: (number | null)[];
  dashed?: boolean;
  area?: boolean;
}

export function TimeChart({
  xs,
  series,
  stacked,
  unit,
  fmtX,
}: {
  xs: number[];
  series: LineSeries[];
  stacked?: boolean;
  unit?: string;
  fmtX: (x: number) => string;
}) {
  const { wrap, show, hide, node } = useTip();
  const [hover, setHover] = useState<number | null>(null);
  const W = 640;
  const H = 240;
  const L = 40;
  const B = 24;
  const T = 8;
  const n = xs.length;
  // Для stacked — накопичення знизу вгору
  const cum: number[][] = [];
  if (stacked) {
    const acc = Array(n).fill(0) as number[];
    for (const s of series) {
      const row = s.values.map((v, i) => (acc[i]! += v ?? 0));
      cum.push(row);
    }
  }
  const allVals = stacked
    ? (cum[cum.length - 1] ?? [])
    : series.flatMap((s) => s.values.filter((v): v is number => v !== null));
  const max = niceMax(Math.max(1, ...allVals));
  const x = (i: number) => L + (n <= 1 ? 0 : (i / (n - 1)) * (W - L - 8));
  const y = (v: number) => T + (H - T - B) * (1 - v / max);
  const ticks = Math.min(6, n);
  const onMove = (e: MouseEvent) => {
    const svg = (e.currentTarget as SVGElement).closest('svg')!;
    const r = svg.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    const i = Math.max(0, Math.min(n - 1, Math.round(((px - L) / (W - L - 8)) * (n - 1))));
    setHover(i);
    show(
      e,
      <>
        <strong>{fmtX(xs[i]!)}</strong>
        {[...series].reverse().map((s) =>
          s.values[i] === null ? null : (
            <div key={s.label}>
              <span class="legend__swatch" style={{ background: s.color }} /> {s.label}:{' '}
              {fmtN(s.values[i] ?? 0)} {unit ?? ''}
            </div>
          ),
        )}
      </>,
    );
  };
  return (
    <div class="viz" ref={wrap}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={series.map((s) => s.label).join(', ')}>
        {[0, 0.5, 1].map((k) => (
          <g key={k}>
            <line x1={L} x2={W - 8} y1={y(max * k)} y2={y(max * k)} class="viz-grid" />
            <text x={L - 6} y={y(max * k) + 4} text-anchor="end" class="viz-tick">
              {fmtN(max * k)}
            </text>
          </g>
        ))}
        {Array.from({ length: ticks }, (_, k) => Math.round((k * (n - 1)) / Math.max(1, ticks - 1))).map(
          (i) => (
            <text key={i} x={x(i)} y={H - 6} text-anchor="middle" class="viz-tick">
              {xs[i] !== undefined ? fmtX(xs[i]!) : ''}
            </text>
          ),
        )}
        {stacked
          ? series.map((s, j) => {
              const top = cum[j]!;
              const bottom = j > 0 ? cum[j - 1]! : Array(n).fill(0);
              const d =
                `M${top.map((v, i) => `${x(i)},${y(v)}`).join('L')}` +
                `L${[...bottom]
                  .reverse()
                  .map((v, k) => `${x(n - 1 - k)},${y(v as number)}`)
                  .join('L')}z`;
              return <path key={s.label} d={d} fill={s.color} class="viz-area" />;
            })
          : series.map((s) => {
              const segs: string[] = [];
              let cur = '';
              s.values.forEach((v, i) => {
                if (v === null) {
                  if (cur) segs.push(cur);
                  cur = '';
                } else cur += `${cur ? 'L' : 'M'}${x(i)},${y(v)}`;
              });
              if (cur) segs.push(cur);
              return (
                <path
                  key={s.label}
                  d={segs.join('')}
                  fill="none"
                  stroke={s.color}
                  class={`viz-line ${s.dashed ? 'viz-line--dashed' : ''}`}
                />
              );
            })}
        <line x1={L} x2={W - 8} y1={y(0)} y2={y(0)} class="viz-axis" />
        {hover !== null && (
          <g pointer-events="none">
            <line x1={x(hover)} x2={x(hover)} y1={T} y2={H - B} class="viz-crosshair" />
            {!stacked &&
              series.map((s) =>
                s.values[hover] === null || s.dashed ? null : (
                  <circle
                    key={s.label}
                    cx={x(hover)}
                    cy={y(s.values[hover]!)}
                    r={4}
                    fill={s.color}
                    class="viz-dot"
                  />
                ),
              )}
          </g>
        )}
        <rect
          x={L}
          y={T}
          width={W - L - 8}
          height={H - T - B}
          fill="transparent"
          onMouseMove={onMove}
          onMouseLeave={() => {
            setHover(null);
            hide();
          }}
        />
      </svg>
      {node}
    </div>
  );
}

// ---- Heatmap ---------------------------------------------------------------
export function HeatmapChart({
  rows,
  days,
  max,
  fmtX,
}: {
  rows: { label: string; counts: number[] }[];
  days: number[];
  max: number;
  fmtX: (x: number) => string;
}) {
  const { wrap, show, hide, node } = useTip();
  const LABEL = 110;
  const C = 11;
  const G = 2;
  const W = LABEL + days.length * (C + G);
  const H = rows.length * (C + G) + 20;
  // Послідовна шкала одного відтінку (5 кроків)
  const step = (v: number) => (v === 0 ? 0 : Math.min(5, Math.ceil((v / Math.max(1, max)) * 5)));
  return (
    <div class="viz scroll-x" ref={wrap}>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        style={{ minWidth: `${Math.min(W, 900)}px` }}
        role="img"
        aria-label={t('chart.heatmap')}
      >
        {rows.map((r, i) => (
          <g key={r.label}>
            <text x={LABEL - 8} y={i * (C + G) + C - 1} text-anchor="end" class="viz-label">
              {r.label.length > 14 ? r.label.slice(0, 13) + '…' : r.label}
            </text>
            {r.counts.map((v, j) => (
              <rect
                key={j}
                x={LABEL + j * (C + G)}
                y={i * (C + G)}
                width={C}
                height={C}
                rx={2}
                class={`heat heat--${step(v)}`}
                onMouseMove={(e) =>
                  show(
                    e,
                    <>
                      <strong>{r.label}</strong>
                      <div>
                        {fmtX(days[j]!)}: {v}
                      </div>
                    </>,
                  )
                }
                onMouseLeave={hide}
              />
            ))}
          </g>
        ))}
        {days.map((d, j) =>
          j % 7 === 0 ? (
            <text key={d} x={LABEL + j * (C + G)} y={H - 4} class="viz-tick">
              {fmtX(d)}
            </text>
          ) : null,
        )}
      </svg>
      {node}
    </div>
  );
}

// ---- Stat tile -------------------------------------------------------------
export function Stat({
  label,
  value,
  sub,
  status,
}: {
  label: string;
  value: string;
  sub?: string;
  status?: 'good' | 'warning' | 'critical';
}) {
  const icon = status === 'good' ? '✓' : status === 'warning' ? '!' : status === 'critical' ? '⚠' : null;
  return (
    <div class={`stat ${status ? `stat--${status}` : ''}`}>
      <div class="stat__label">{label}</div>
      <div class="stat__value">
        {icon && (
          <span class="stat__icon" aria-hidden="true">
            {icon}
          </span>
        )}
        {value}
      </div>
      {sub && <div class="stat__sub">{sub}</div>}
    </div>
  );
}
