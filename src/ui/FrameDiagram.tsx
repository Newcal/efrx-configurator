import { letter, placeMotors } from '../vehicle/frames';
import type { MotorPos } from '../vehicle/frames';

interface Props {
  layout: MotorPos[];
  size?: number;
  /** Interactive diagram for motor testing. */
  onTest?: (order: number) => void;
  canTest?: boolean;
  /** PWM per motor number, to light spinning motors. */
  outputs?: (motor: number) => number;
  compact?: boolean;
  label?: string;
}

const CW = '#22e4f0';
const CCW = '#ff2bd6';

/** Top view, nose up. Cyan props spin clockwise, magenta counter clockwise. */
export function FrameDiagram({ layout, size = 300, onTest, canTest = false, outputs, compact = false, label }: Props) {
  const c = size / 2;
  const n = layout.length;
  const positions = new Set(layout.map(m => `${m.x.toFixed(2)},${m.y.toFixed(2)}`)).size;
  const coaxial = positions < n;
  const prop = Math.max(compact ? 7 : 16, Math.min(compact ? 16 : 32, (size * 0.42) / Math.max(4, positions) * 1.5));
  const placed = placeMotors(layout, size, prop + (compact ? 3 : coaxial ? 22 : 14));
  const font = compact ? (positions > 8 ? 0 : 9) : 15;
  return (
    <svg role="img" aria-label={label ?? `Motor layout, ${n} motors, nose up`} viewBox={`0 0 ${size} ${size}`} style={{ width: '100%', maxWidth: `${size}px`, display: 'block', margin: '0 auto' }}>
      <path d={`M${c} ${compact ? 6 : 14} l${compact ? 6 : 11} ${compact ? 9 : 16} h-${compact ? 12 : 22}z`} fill="#ffe814" />
      {placed.map(m => (
        <line x1={c} y1={c} x2={m.px} y2={m.py} stroke="#3a4150" stroke-width={compact ? 4 : 8} stroke-linecap="round" />
      ))}
      <rect x={c - size * 0.07} y={c - size * 0.08} width={size * 0.14} height={size * 0.16} rx={size * 0.03} fill="#151923" stroke="#4a5263" stroke-width="2" />
      {placed.map(m0 => {
        // Coaxial frames in the full size diagram: top and bottom motors side by side across the arm end,
        // each its own clickable disc (nested rings left the bottom motors with nothing to click)
        const split = coaxial && !compact;
        let m = m0;
        if (split) {
          const dx = m0.px - c, dy = m0.py - c, len = Math.hypot(dx, dy) || 1;
          const side = m0.layer > 0 ? 1 : -1;
          m = { ...m0, px: m0.px + (-dy / len) * prop * 0.8 * side, py: m0.py + (dx / len) * prop * 0.8 * side };
        }
        const pwm = outputs?.(m.motor) ?? 0;
        const spinning = pwm > 1050;
        const color = m.spin === 'CW' ? CW : m.spin === 'CCW' ? CCW : '#8b93a3';
        const lower = m.layer > 0 && !split;
        const r = split ? prop * 0.74 : lower ? prop * 0.66 : prop;
        const interactive = !!onTest;
        // Second motor on the arm: dashed inner ring, label outside the ring
        const lx = m.px;
        const ly = m.py + prop + 15;
        const body = (
          <>
            <circle class="prop" cx={m.px} cy={m.py} r={r} fill={spinning ? `${color}33` : lower ? 'none' : '#0e1016'} stroke={color}
              stroke-width="2" stroke-opacity="0.9" stroke-dasharray={lower || (split && m.layer > 0) ? '4 3' : undefined} />
            {split && (
              <>
                <path d={arrow(m.px, m.py, r + 4, m.spin)} fill="none" stroke={color} stroke-width="1.4" stroke-opacity="0.7" />
                <text x={m.px} y={m.py - 3} text-anchor="middle" fill="#f2f4f7" font-size="14" font-weight="700" font-family="JetBrains Mono, monospace">{letter(m.order)}</text>
                <text x={m.px} y={m.py + 10} text-anchor="middle" fill="#8b93a3" font-size="9" font-family="JetBrains Mono, monospace">M{m.motor} {m.spin}</text>
              </>
            )}
            {!compact && !lower && !split && <path d={arrow(m.px, m.py, prop + 5, m.spin)} fill="none" stroke={color} stroke-width="1.6" stroke-opacity="0.7" />}
            {!lower && !split && font > 0 && (
              <text x={m.px} y={m.py + (compact ? 3 : coaxial ? -6 : -2)} text-anchor="middle" fill="#f2f4f7" font-size={font} font-weight="700" font-family="JetBrains Mono, monospace">
                {compact ? m.motor : letter(m.order)}
              </text>
            )}
            {!compact && !lower && !coaxial && (
              <text x={m.px} y={m.py + 14} text-anchor="middle" fill="#8b93a3" font-size="10" font-family="JetBrains Mono, monospace">M{m.motor} {m.spin || 'n/a'}</text>
            )}
            {!compact && coaxial && !lower && !split && (
              <text x={m.px} y={m.py + 9} text-anchor="middle" fill="#8b93a3" font-size="9" font-family="JetBrains Mono, monospace">M{m.motor} {m.spin}</text>
            )}
            {!compact && lower && (
              <text x={lx} y={ly} text-anchor="middle" fill="#c9ced8" font-size="11" font-family="JetBrains Mono, monospace">
                <tspan font-weight="700" fill="#f2f4f7">{letter(m.order)}</tspan> M{m.motor} {m.spin}
              </text>
            )}
          </>
        );
        if (!interactive) return <g>{body}</g>;
        return (
          <g class="motor-btn" role="button" tabIndex={canTest ? 0 : -1} aria-disabled={!canTest}
            aria-label={`Test motor ${letter(m.order)}, output ${m.motor}, ${m.spin}`}
            onClick={() => canTest && onTest!(m.order)}
            onKeyDown={e => { if (canTest && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onTest!(m.order); } }}>
            {body}
            {/* Hit area over the whole prop disc and labels, so the click never lands on a gap */}
            <circle cx={m.px} cy={m.py + (split ? 3 : lower ? 8 : 0)} r={split ? r + 3 : prop + (lower ? 12 : 6)} fill="transparent" pointer-events="all" />
          </g>
        );
      })}
    </svg>
  );
}

/** Short arc with an arrow head showing prop rotation, drawn above the motor. */
function arrow(x: number, y: number, r: number, spin: string): string {
  if (!spin) return '';
  const a0 = (-125 * Math.PI) / 180;
  const a1 = (-55 * Math.PI) / 180;
  const [s, e] = spin === 'CW' ? [a0, a1] : [a1, a0];
  const sx = x + r * Math.cos(s), sy = y + r * Math.sin(s);
  const ex = x + r * Math.cos(e), ey = y + r * Math.sin(e);
  const sweep = spin === 'CW' ? 1 : 0;
  // Arrow head at the end, pointing along the direction of travel
  const t = spin === 'CW' ? e + Math.PI / 2 : e - Math.PI / 2;
  const hx1 = ex - 6 * Math.cos(t - 0.5), hy1 = ey - 6 * Math.sin(t - 0.5);
  const hx2 = ex - 6 * Math.cos(t + 0.5), hy2 = ey - 6 * Math.sin(t + 0.5);
  return `M${sx.toFixed(1)} ${sy.toFixed(1)} A${r} ${r} 0 0 ${sweep} ${ex.toFixed(1)} ${ey.toFixed(1)} M${hx1.toFixed(1)} ${hy1.toFixed(1)} L${ex.toFixed(1)} ${ey.toFixed(1)} L${hx2.toFixed(1)} ${hy2.toFixed(1)}`;
}
