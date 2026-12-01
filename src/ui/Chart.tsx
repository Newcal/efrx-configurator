import { useEffect, useRef } from 'preact/hooks';
import uPlot from 'uplot';
import 'uplot/dist/uPlot.min.css';

export interface ChartSeries { label: string; color: string; width?: number; dash?: number[]; scale?: string }

interface Props {
  /** data[0] is the x axis (seconds), then one array per series. */
  data: (number | null)[][];
  series: ChartSeries[];
  height?: number;
  yLabel?: string;
  y2Label?: string;
  xLabel?: string;
  /** Keep the current zoom when data updates (log viewer); live charts follow the data. */
  keepZoom?: boolean;
  ariaLabel: string;
}

const AXIS = { stroke: '#8b93a3', grid: { stroke: '#1b1f28', width: 1 }, ticks: { stroke: '#262b36', width: 1 }, font: '11px JetBrains Mono, monospace' };

/** uPlot line chart in the EFRX theme. Drag to zoom, double click to reset. */
export function Chart({ data, series, height = 280, yLabel, y2Label, xLabel = 's', keepZoom = false, ariaLabel }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const plot = useRef<uPlot | null>(null);
  const sig = series.map(s => `${s.label}${s.color}${s.scale ?? ''}`).join('|');

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const hasY2 = series.some(s => s.scale === 'y2');
    const opts: uPlot.Options = {
      width: Math.max(200, el.clientWidth),
      height,
      cursor: { drag: { x: true, y: false }, points: { size: 6 } },
      legend: { live: true },
      scales: { x: { time: false } },
      axes: [
        { ...AXIS, label: xLabel, labelSize: 14, labelFont: '11px Inter, sans-serif' },
        { ...AXIS, label: yLabel, labelSize: yLabel ? 16 : 0, labelFont: '11px Inter, sans-serif', size: 56 },
        ...(hasY2 ? [{ ...AXIS, scale: 'y2', side: 1, grid: { show: false }, label: y2Label, labelSize: y2Label ? 16 : 0, labelFont: '11px Inter, sans-serif', size: 56 } as uPlot.Axis] : []),
      ],
      series: [
        { label: xLabel },
        ...series.map(s => ({ label: s.label, stroke: s.color, width: s.width ?? 1.5, dash: s.dash, scale: s.scale ?? 'y', points: { show: false } })),
      ],
    };
    plot.current = new uPlot(opts, data as uPlot.AlignedData, el);
    const ro = new ResizeObserver(() => plot.current?.setSize({ width: Math.max(200, el.clientWidth), height }));
    ro.observe(el);
    return () => { ro.disconnect(); plot.current?.destroy(); plot.current = null; };
    // Rebuild only when the series set changes; data updates go through setData below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig, height]);

  useEffect(() => {
    plot.current?.setData(data as uPlot.AlignedData, !keepZoom);
  }, [data, keepZoom]);

  return <div class="chart" ref={box} role="img" aria-label={ariaLabel} />;
}

export const PALETTE = ['#22e4f0', '#ff2bd6', '#ffe814', '#3df06a', '#4d6bff', '#ff8a3d', '#b48cff', '#e6e9ef'];
