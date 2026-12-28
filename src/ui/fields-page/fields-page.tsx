'use client';
import { Search } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { FieldInfo } from '../../api/types.ts';
import { errorsOf, useFields, useUniverses } from '../api.ts';
import { TableSkeleton } from '../data-table.tsx';
import { exampleOf, grouped } from '../field-groups.ts';
import { insertCondition } from '../handover.ts';
import { Badge, Button, Input } from '../kit/controls.tsx';
import { CopyButton } from '../kit/copy-button.tsx';
import { Refusal, SmallPrint } from '../results.tsx';

const SOURCES: Record<string, string> = { DB: 'Local database', MCP: 'NSE, not stored', Fundamental: 'Screener.in export' };

/** Everything a query can use, with an example for each. */
export function FieldsPage() {
  const { data, error } = useFields();
  const { data: labels } = useUniverses();
  const [search, setSearch] = useState('');
  if (error) return <Refusal errors={errorsOf(error)} />;
  if (!data) return <TableSkeleton label="Loading the fields" />;
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const found = data.fields.filter((field) => words.every((word) => [field.name, ...field.aliases, field.meaning, field.formula, field.label].join(' ').toLowerCase().includes(word)));
  const available = data.fields.filter((field) => !field.unavailable_because).length;
  const head = 'sticky top-0 bg-surface px-3 py-2 font-medium border-b border-line-2';
  return (
    <main className="flex min-h-0 flex-1 flex-col gap-3 p-3 sm:p-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1">
          <h1 className="text-[15px] font-semibold">Fields</h1>
          <p className="max-w-3xl text-[13px] text-ink-2">
            {available} of {data.fields.length} have data now. Capitals and spaces do not matter, and every other name works in a query too. Insert adds the example to your last query without running it.
          </p>
        </div>
        <label className="relative w-full sm:w-72">
          <span className="sr-only">Search the fields</span>
          <Search aria-hidden className="absolute top-2 left-2.5 size-4 text-ink-2" />
          <Input type="search" autoFocus placeholder="Search, such as RSI or debt" value={search} onChange={(event) => setSearch(event.target.value)} className="w-full pl-8" />
        </label>
      </div>
      <div role="region" aria-label="Fields" tabIndex={0} className="min-h-0 flex-1 overflow-auto rounded-md border border-line bg-surface">
        <table className="w-full min-w-[1080px] border-separate border-spacing-0 text-[13px]">
          <thead className="text-left text-xs text-ink-2">
            <tr>
              <th className={head}>Field</th>
              <th className={head}>Aliases</th>
              <th className={head}>Unit</th>
              <th className={head}>Source</th>
              <th className={head}>Available</th>
              <th className={head}>Example</th>
              <th className={head}>
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          {grouped(found).map((group) => (
            <tbody key={group.name}>
              <tr>
                <th colSpan={7} scope="rowgroup" className="border-b border-line bg-hover px-3 py-1.5 text-left text-xs font-medium text-ink-2">
                  {group.name}
                </th>
              </tr>
              {group.fields.map((field) => (
                <FieldRow key={field.name} field={field} />
              ))}
            </tbody>
          ))}
        </table>
        {found.length === 0 && <p className="px-4 py-10 text-center text-[13px] text-ink-2">No field is called or described like that.</p>}
      </div>
      {labels && <SmallPrint labels={labels} className="px-0 py-0" />}
    </main>
  );
}

function FieldRow({ field }: { field: FieldInfo }) {
  const router = useRouter();
  const example = exampleOf(field);
  const cell = 'border-b border-line px-3 py-1.5 align-top';
  return (
    <tr>
      <td className={`${cell} w-64`}>
        <span className="font-medium">{field.name}</span>
        {field.label && <Badge className="ml-1.5">{field.label}</Badge>}
        {field.formula && <span className="block font-mono text-xs leading-5">= {field.formula}</span>}
        {field.meaning && <span className="block text-xs text-ink-2">{field.meaning.replaceAll('`', '')}</span>}
      </td>
      <td className={`${cell} w-60 text-ink-2`}>{field.aliases.join(', ')}</td>
      <td className={`${cell} w-20 whitespace-nowrap`}>{field.unit}</td>
      <td className={`${cell} w-36 whitespace-nowrap`}>{SOURCES[field.source] ?? field.source}</td>
      <td className={`${cell} w-44`}>{field.unavailable_because ? <Badge tone="warn">{field.unavailable_because}</Badge> : 'Yes'}</td>
      <td className={`${cell} font-mono text-xs leading-5`}>{example}</td>
      <td className={`${cell} w-44`}>
        <span className="flex justify-end gap-1">
          <CopyButton variant="ghost" size="xs" aria-label={`Copy ${field.name}`} text={() => field.name}>
            Copy
          </CopyButton>
          <Button variant="ghost" size="xs" aria-label={`Insert ${example} into the query`} onClick={() => router.push(insertCondition(example))}>
            Insert
          </Button>
        </span>
      </td>
    </tr>
  );
}
