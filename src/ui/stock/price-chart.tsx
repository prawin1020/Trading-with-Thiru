'use client';
import type { IChartApi, ISeriesApi, SeriesMarker, Time } from 'lightweight-charts';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { HistoryAnswer, IsoDate } from '../../api/types.ts';
import { addMonths } from '../../market/dates.ts';
import { BLANK, formatCount, formatDate, formatPrice } from '../format.ts';
import { Toggle } from '../shadcn/toggle.tsx';
import { ToggleGroup, ToggleGroupItem } from '../shadcn/toggle-group.tsx';
import { useIsDark } from '../theme.tsx';
import { aboutLongAverage, marksOf, stretches, type LineKey, type Mark, type Point } from './chart-data.ts';

const LINES: { key: LineKey; name: string; color: string }[] = [
  { key: 'close', name: 'Close', color: '--series-1' },
  { key: 'dma_50', name: 'DMA 50', color: '--series-2' },
  { key: 'dma_200', name: 'DMA 200', color: '--series-3' },
];
const RANGES = [{ name: '6M', months: 6 }, { name: '1Y', months: 12 }];

/** Adjusted closes with both long averages. One axis, since all three are prices. */
export function PriceChart({ history }: { history: HistoryAnswer }) {
  const [range, setRange] = useState(RANGES[1]!);
  const [hidden, setHidden] = useState<LineKey[]>([]);
  const [pointed, setPointed] = useState<IsoDate>();
  const box = useRef<HTMLDivElement>(null);
  const series = useRef(new Map<LineKey, ISeriesApi<'Line'>[]>());
  const isDark = useIsDark();

  const newest = history.prices.at(-1)!;
  const prices = useMemo(() => history.prices.filter(({ date }) => date >= addMonths(newest.date, -range.months)), [history, newest, range]);
  const marks = useMemo(() => marksOf({ ...history, prices }), [history, prices]);

  useEffect(() => {
    let chart: IChartApi | undefined;
    let isGone = false;
    void import('lightweight-charts').then(({ createChart, createSeriesMarkers, LineSeries }) => {
      if (isGone || !box.current) return;
      const { current: place } = box;
      // The page keeps a light and a dark value under each name, and only a real element shows which one counts.
      const color = (name: string) => {
        place.style.color = `var(${name})`;
        return getComputedStyle(place).color;
      };
      chart = createChart(place, {
        autoSize: true,
        layout: { background: { color: 'transparent' }, textColor: color('--ink-2'), fontFamily: getComputedStyle(document.body).fontFamily, fontSize: 11 },
        grid: { vertLines: { visible: false }, horzLines: { color: color('--line') } },
        rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.14, bottom: 0.06 } },
        timeScale: { borderColor: color('--line-2'), rightOffsetPixels: 36 }, // Room for a word above the newest day.
        crosshair: { horzLine: { visible: false, labelVisible: false }, vertLine: { color: color('--ink-2'), style: 0, width: 1, labelBackgroundColor: color('--ink') } },
        localization: { priceFormatter: formatPrice, tickmarksPriceFormatter: (ticks: number[]) => ticks.map(ticks.every(Number.isInteger) ? formatCount : formatPrice), timeFormatter: (time: Time) => formatDate(String(time)) },
        // The page scrolls with the wheel, and the buttons choose the range.
        handleScroll: false,
        handleScale: false,
      });
      const breaks = marks.filter(({ kind }) => kind === 'break').map(({ date }) => date);
      for (const { key, color: name } of LINES) {
        const lines = stretches(prices, key, breaks).map((stretch) => {
          const isLast = stretch.at(-1)!.date === newest.date;
          const line = chart!.addSeries(LineSeries, { color: color(name), lineWidth: 2, priceLineVisible: false, lastValueVisible: isLast, visible: !hidden.includes(key) });
          line.setData(stretch.map(({ date, value }) => ({ time: date, value })));
          const signs = key !== 'close' ? [] : marks.filter(({ date }) => date >= stretch[0]!.date && date <= stretch.at(-1)!.date);
          createSeriesMarkers(line, signs.map(({ date, text, kind }): SeriesMarker<Time> => ({ time: date, position: 'aboveBar', shape: kind === 'break' ? 'square' : 'circle', color: color(kind === 'break' ? '--warn' : '--ink-2'), size: 0.6, ...(kind !== 'dividend' && { text }) })));
          return line;
        });
        series.current.set(key, lines);
      }
      chart.subscribeCrosshairMove(({ time }) => setPointed(time === undefined ? undefined : String(time)));
      chart.timeScale().fitContent();
    });
    return () => {
      isGone = true;
      series.current.clear();
      chart?.remove();
    };
    // `hidden` is applied below, without drawing everything anew.
  }, [prices, marks, isDark]);

  useEffect(() => {
    for (const [key, lines] of series.current) for (const line of lines) line.applyOptions({ visible: !hidden.includes(key) });
  }, [hidden]);

  const point = prices.find(({ date }) => date === pointed) ?? newest;
  const event = marks.find(({ date }) => date === point.date);
  return (
    <figure className="space-y-2" aria-label={`Closing prices of ${history.symbol}, adjusted for splits and bonuses`}>
      <div className="flex items-center justify-between gap-3 text-[13px]">
        <p data-testid="chart-event">
          <span className="font-semibold">{event ? event.text : 'Closing price'}</span> <span className="text-ink-2">{event ? `on ${formatDate(event.date)}` : 'in rupees, adjusted for splits and bonuses'}</span>
        </p>
        <ToggleGroup type="single" variant="outline" size="sm" aria-label="Range" value={range.name} onValueChange={(chosen) => chosen && setRange(RANGES.find(({ name }) => name === chosen)!)}>
          {RANGES.map(({ name }) => (
            <ToggleGroupItem key={name} value={name} className="data-[state=on]:bg-line">
              {name}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[13px] tabular-nums">
        <span className="w-[5.5rem] text-ink-2" data-testid="chart-date">{formatDate(point.date)}</span>
        {LINES.map(({ key, name, color }) => {
          const text = (
            <>
              <span aria-hidden className="h-0.5 w-3.5 rounded-full" style={{ background: `var(${color})` }} />
              <span className="font-medium" data-testid={`chart-${key}`}>{point[key] === null ? BLANK : formatPrice(point[key])}</span>
              <span className="text-ink-2">{name}</span>
            </>
          );
          if (key === 'close') return <span key={key} className="flex items-center gap-1.5">{text}</span>;
          const isHidden = hidden.includes(key);
          return (
            <Toggle key={key} variant="outline" size="sm" pressed={!isHidden} title={isHidden ? `Show ${name}` : `Hide ${name}`} onPressedChange={() => setHidden(isHidden ? hidden.filter((other) => other !== key) : [...hidden, key])} className="h-7 gap-1.5 px-2 data-[state=off]:opacity-45 data-[state=on]:bg-transparent">
              {text}
            </Toggle>
          );
        })}
      </div>
      <div ref={box} className="h-72 w-full" data-testid="price-chart" />
      <figcaption className="text-xs text-ink-2">{aboutLongAverage({ ...history, prices })}</figcaption>
      <PriceTable prices={prices} marks={marks} />
    </figure>
  );
}

/** The chart as a table, for those who cannot see it or want the numbers. */
function PriceTable({ prices, marks }: { prices: Point[]; marks: Mark[] }) {
  const [open, setOpen] = useState(false);
  return (
    <details className="text-[13px]" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="w-fit rounded text-ink-2 hover:text-ink">Show as a table</summary>
      {open && (
        <div className="mt-2 max-h-72 overflow-y-auto rounded-md border border-line" tabIndex={0} role="region" aria-label="Prices as a table">
          <table className="w-full text-right text-xs tabular-nums">
            <thead className="sticky top-0 bg-surface text-ink-2">
              <tr>
                <th className="px-2.5 py-1.5 text-left font-medium">Date</th>
                {LINES.map(({ key, name }) => (
                  <th key={key} className="px-2.5 py-1.5 font-medium">{name}</th>
                ))}
                <th className="px-2.5 py-1.5 text-left font-medium">Event</th>
              </tr>
            </thead>
            <tbody>
              {prices.toReversed().map((point) => (
                <tr key={point.date} className="border-t border-line">
                  <td className="px-2.5 py-1 text-left whitespace-nowrap">{formatDate(point.date)}</td>
                  {LINES.map(({ key }) => (
                    <td key={key} className="px-2.5 py-1">{point[key] === null ? BLANK : formatPrice(point[key])}</td>
                  ))}
                  <td className="px-2.5 py-1 text-left">{marks.find(({ date }) => date === point.date)?.text}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </details>
  );
}
