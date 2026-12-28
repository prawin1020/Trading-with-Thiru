'use client';
import { Play } from 'lucide-react';
import type { KeyboardEvent, ReactNode } from 'react';
import type { ApiError, FieldInfo } from '../../api/types.ts';
import { fieldsIn } from '../../query/ast.ts';
import { fieldNamed } from '../api.ts';
import { Banner, Button } from '../kit/controls.tsx';
import type { Draft } from './use-draft.ts';

interface Props {
  draft: Draft;
  fields: FieldInfo[] | undefined;
  onRun: () => void;
  /** What stands below the text, in the same frame. */
  children: ReactNode;
}

export function QueryBox({ draft, fields, onRun, children }: Props) {
  const runOnEnter = (event: KeyboardEvent) => {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    onRun();
  };
  const mistake = draft.errors.find((error) => error.code !== 'FIELD_NOT_AVAILABLE');
  return (
    <form
      className="rounded-lg border border-line-2 bg-surface has-[textarea:focus-visible]:border-accent has-[textarea:focus-visible]:ring-1 has-[textarea:focus-visible]:ring-accent"
      onSubmit={(event) => {
        event.preventDefault();
        onRun();
      }}
    >
      <div className="flex flex-col gap-2 p-3 sm:flex-row sm:items-start">
        <label htmlFor="query" className="sr-only">
          Query
        </label>
        <textarea
          id="query"
          value={draft.text}
          onChange={(event) => draft.setText(event.target.value)}
          onKeyDown={runOnEnter}
          rows={1}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          placeholder="Close > DMA 200 AND RSI between 50 and 70"
          aria-invalid={mistake !== undefined}
          aria-describedby="query-status"
          className="field-sizing-content max-h-60 min-h-9 w-full flex-1 resize-none bg-surface px-1 py-1.5 font-mono text-[14px] leading-6 outline-none placeholder:text-ink-2"
        />
        <Button type="submit" look="primary" className="h-9 px-4 text-sm">
          <Play aria-hidden className="fill-current" />
          Run
        </Button>
      </div>
      <div id="query-status" aria-live="polite">
        {mistake ? <Mistake text={draft.textOfErrors} error={mistake} /> : draft.tree && <NoData names={fieldsIn(draft.tree)} fields={fields} />}
      </div>
      <div className="border-t border-line px-3 py-2.5">{children}</div>
    </form>
  );
}

/** What is wrong and where, with a copy of the query in which the place is marked. */
export function Mistake({ text, error }: { text: string; error: ApiError }) {
  const place = 'position' in error && error.position <= text.length ? { start: error.position, end: error.position + error.length } : undefined;
  return (
    <div className="space-y-1 border-t border-bad-line bg-bad-wash px-4 py-2.5 text-[13px] text-bad">
      <p>
        <span className="font-semibold">{error.message}</span> {error.suggestion && `${error.suggestion}${/[.?!]$/.test(error.suggestion) ? '' : '.'}`}
      </p>
      {place && (
        <p className="font-mono text-xs break-words whitespace-pre-wrap">
          {text.slice(0, place.start)}
          <mark className="rounded-sm bg-bad px-px text-surface">{text.slice(place.start, place.end) || '\u00a0'}</mark>
          {text.slice(place.end)}
        </p>
      )}
    </div>
  );
}

/** Says before a run that it cannot work, and why. The reasons are the API's own. */
function NoData({ names, fields }: { names: string[]; fields: FieldInfo[] | undefined }) {
  const lacking = [...new Set(names)].flatMap((name) => fieldNamed(fields, name) ?? []).filter((field) => field.unavailable_because);
  if (lacking.length === 0) return null;
  const refused = lacking.filter((field) => !field.available_now);
  return (
    <Banner tone="warn" className="rounded-none border-x-0 border-b-0 px-4" title={`No data yet for ${lacking.map(({ name, unavailable_because }) => `${name} (${unavailable_because})`).join(', ')}`} data-testid="no-data-warning">
      <p>{refused.length > 0 ? `The query is right, but a run will answer FIELD_NOT_AVAILABLE and find no stocks. Leave out ${refused.map(({ name }) => name).join(', ')} to get results now.` : 'A run can test no stock on it.'}</p>
    </Banner>
  );
}
