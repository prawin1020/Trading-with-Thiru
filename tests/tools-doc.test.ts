import { describe, expect, it } from 'vitest';
import { abridge, isReadOnly, renderServer, typeLabel, type Discovery } from '../src/mcp/tools-doc.ts';

const discovery: Discovery = {
  server: 'cm-market',
  url: 'https://example.test/mcp',
  discoveredAt: '2026-12-26T00:00:00.000Z',
  description: { name: 'mock', version: '1', protocolVersion: '2025-06-18', instructions: undefined },
  tools: [
    {
      name: 'fake_quote',
      annotations: { readOnlyHint: true },
      description: 'First line.\n\nSecond | line.',
      inputSchema: {
        type: 'object',
        properties: {
          symbol: { type: 'string', description: 'Ticker,\n  e.g. A|B' },
          limit: { type: 'integer', default: 0, minimum: 0, maximum: 50 },
        },
        required: ['symbol'],
      },
    },
    { name: 'fake_ping', annotations: { readOnlyHint: true }, inputSchema: { type: 'object' } },
    { name: 'fake_admin', annotations: { readOnlyHint: false }, inputSchema: { type: 'object' } },
    { name: 'fake_unlabelled', inputSchema: { type: 'object' } },
  ],
};

describe('renderServer', () => {
  const doc = renderServer(discovery, [
    { server: 'cm-market', tool: 'fake_quote', args: { symbol: 'X' }, capturedAt: 'T1', outcome: { ok: true, data: { rows: [1, 2, '... 1 more'] } } },
    { server: 'cm-market', tool: 'fake_ping', args: {}, capturedAt: 'T2', outcome: { ok: false, error: 'down' } },
    { server: 'nse-bhavcopy', tool: 'fake_quote', args: { symbol: 'OTHER' }, capturedAt: 'T3', outcome: { ok: true, data: {} } },
  ]);

  it('documents each parameter, keeping a default of 0 and escaping table pipes', () => {
    expect(doc).toContain('| `symbol` | string | yes |  | Ticker, e.g. A\\|B |');
    expect(doc).toContain('| `limit` | integer (>= 0, <= 50) | no | `0` |  |');
    expect(doc).toContain('| [`fake_quote`](#cm-market-fake_quote) | **symbol**, limit |');
  });

  it('shows successful and failed samples, only for its own server', () => {
    expect(doc).toContain('"... 1 more"');
    expect(doc).toContain('Returned an error: `down`');
    expect(doc).not.toContain('OTHER');
  });

  it('says so when a tool has no sample', () => {
    expect(renderServer(discovery, [])).toContain('*No sample captured.*');
  });
});

it('treats a tool as unsafe unless the server marks it read-only', () => {
  expect(discovery.tools.filter(isReadOnly).map((t) => t.name)).toEqual(['fake_quote', 'fake_ping']);
  expect(renderServer(discovery, []).match(/Never called by this app/g)).toHaveLength(2);
});

describe('typeLabel', () => {
  it.each([
    [{ anyOf: [{ type: 'string' }, { type: 'null' }] }, 'string | null'],
    [{ type: ['integer', 'null'] }, 'integer | null'],
    [{ enum: ['a', 'b'] }, '"a" | "b"'],
    [{ type: 'array', items: { type: 'string' }, maxItems: 50 }, 'string[] (max 50)'],
    [{ $ref: '#/$defs/Side' }, '"up" | "down"'],
    [{}, 'any'],
  ])('%j -> %s', (schema, expected) => {
    expect(typeLabel(schema, { Side: { enum: ['up', 'down'] } })).toBe(expected);
  });
});

it('abridges nested arrays and leaves scalars alone', () => {
  expect(abridge({ a: [[1, 2, 3], 4], b: null, c: 0 })).toEqual({ a: [[1, 2, '... 1 more'], 4], b: null, c: 0 });
});
