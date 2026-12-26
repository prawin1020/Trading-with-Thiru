import { readFileSync } from 'node:fs';
import type { Bar } from '../src/market/adjust.ts';
import { addDays, addMonths, type IsoDate } from '../src/market/dates.ts';
import { NseApi } from '../src/market/nse-api.ts';
import { ToolError } from '../src/mcp/connection.ts';
import type { NseClient, ToolName } from '../src/mcp/nse.ts';
import { SERVERS, type ServerId } from '../src/mcp/servers.ts';
import type { Sample } from '../src/mcp/tools-doc.ts';

type Answers = Partial<Record<ToolName<ServerId>, (args: any) => unknown>>;

/** The real NseApi over canned answers. A call the test did not plan for fails it by name. */
export function fakeNse(answers: Answers) {
  const calls: { tool: string; args: Record<string, unknown> }[] = [];
  const client: Pick<NseClient, 'call'> = {
    call: async (server, tool, args = {}) => {
      calls.push({ tool, args });
      const answer = answers[tool];
      if (!answer) throw new Error(`Unplanned call to ${tool}`);
      return { data: answer(args), source: { server, tool, freshness: SERVERS[server].freshness, fetchedAt: new Date(0), cached: false } };
    },
  };
  return { api: new NseApi(client), calls };
}

/** A response NSE really sent, saved by `npm run discover -- --samples`. Lists were shortened to two items. */
export function realResponse(tool: ToolName<ServerId>): any {
  const samples = JSON.parse(readFileSync(new URL('../docs/mcp/samples.json', import.meta.url), 'utf8')) as Sample[];
  const outcome = samples.find((sample) => sample.tool === tool)?.outcome;
  if (!outcome?.ok) throw new Error(`No good sample of ${tool}`);
  return withoutMarkers(outcome.data);
}

function withoutMarkers(value: unknown): unknown {
  if (Array.isArray(value)) return value.filter((item) => !(typeof item === 'string' && /^\.\.\. \d+ more$/.test(item))).map(withoutMarkers);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, withoutMarkers(child)]));
}

export const symbolNotFound = () => {
  throw new ToolError('get_stock_history: Symbol not found');
};

/** Answers get_stock_history as NSE does: one window per call, and an error for a window with no trades. */
export const servesHistory = (bars: Bar[]) => ({ months, endDate }: { months: number; endDate: IsoDate }) => {
  const start = addMonths(endDate, -months);
  const data = bars.filter((bar) => bar.date >= start && bar.date <= endDate).map((bar) => ({ series: 'EQ', prevClose: bar.close, totalTradedValue: 0, ...bar }));
  return data.length > 0 ? { data, next_end_date: addDays(start, -1) } : symbolNotFound();
};

/** One bar per calendar day, which is denser than a real market but keeps the arithmetic obvious. */
export function dailyBars(from: IsoDate, to: IsoDate, closeOn: (date: IsoDate) => number): Bar[] {
  const bars: Bar[] = [];
  for (let date = from; date <= to; date = addDays(date, 1)) {
    const close = closeOn(date);
    bars.push({ date, open: close, high: close, low: close, close, volume: 1_000 });
  }
  return bars;
}
