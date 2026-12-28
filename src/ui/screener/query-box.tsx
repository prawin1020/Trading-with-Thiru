'use client';
import { Eraser, Play, WandSparkles } from 'lucide-react';
import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import type { ApiError, FieldInfo } from '../../api/types.ts';
import { fieldsIn } from '../../query/ast.ts';
import { proposalsIn } from '../../query/errors.ts';
import { fieldNamed } from '../api.ts';
import { sentence } from '../format.ts';
import { cn } from '../kit/cn.ts';
import { Badge, Banner, Button, Select } from '../kit/controls.tsx';
import { CopyButton } from '../kit/copy-button.tsx';
import type { Draft } from './use-draft.ts';
import { useSuggestions, type SuggestionList } from './use-suggestions.ts';

/** One for each thing the language can do. */
const EXAMPLES = [
  'Close > DMA 200 AND % from 52w High > -5 AND RSI between 50 and 70',
  'Sector = Healthcare AND (Return 3M > 10 OR Volume > 2 * Avg Volume 20D)',
  'Volume > 2 * Avg Volume 20D AND Return 1M > 10 AND Sector != Financials',
  'Sector IN (Healthcare, FMCG) AND NOT Index = Nifty 50',
  'DMA 50 > DMA 200 AND % from DMA 200 between 0 and 10',
  'RS vs Nifty 6M > 20 AND Volatility 30D < 40',
];

interface Props {
  draft: Draft;
  fields: FieldInfo[] | undefined;
  onRun: () => void;
  /** What stands below the text, in the same frame. */
  children: ReactNode;
}

export function QueryBox({ draft, fields, onRun, children }: Props) {
  const box = useRef<HTMLTextAreaElement>(null);
  useFocusOnSlash(box);
  /** Changes the text as typing would, so that Ctrl+Z brings the old one back. */
  const type = (text: string, start: number, end: number) => {
    const { current } = box;
    current?.focus();
    current?.setSelectionRange(start, end);
    const isDone = text === '' ? document.execCommand('delete') : document.execCommand('insertText', false, text);
    if (!isDone) draft.setText(draft.text.slice(0, start) + text + draft.text.slice(end));
  };
  /** The same for a click, which leaves a text that is complete. */
  const put = (text: string, start = 0, end = draft.text.length) => {
    type(text, start, end);
    draft.readNow(draft.text.slice(0, start) + text + draft.text.slice(end));
  };
  const suggestions = useSuggestions(draft.text, fields, type);
  const onKeyDown = (event: KeyboardEvent) => {
    if (suggestions.onKey(event) || event.key !== 'Enter' || !(event.ctrlKey || event.metaKey)) return; // Enter alone makes a new line.
    event.preventDefault();
    suggestions.close();
    onRun();
  };
  // A word that is still being typed is no mistake yet.
  const mistake = suggestions.items.length > 0 ? undefined : draft.errors.find((error) => error.code !== 'FIELD_NOT_AVAILABLE');
  const isEmpty = draft.text === '';
  return (
    <form
      className="rounded-lg border border-line-2 bg-surface has-[textarea:focus-visible]:border-accent has-[textarea:focus-visible]:ring-1 has-[textarea:focus-visible]:ring-accent"
      onSubmit={(event) => {
        event.preventDefault();
        onRun();
      }}
    >
      <div className="flex flex-col gap-2 p-3 pb-2 sm:flex-row sm:items-start">
        <label htmlFor="query" className="sr-only">
          Query
        </label>
        <div className="relative w-full min-w-0 flex-1">
          <textarea
            ref={box}
            id="query"
            value={draft.text}
            onChange={(event) => {
              draft.setText(event.target.value);
              suggestions.open(event.target.selectionStart);
            }}
            onKeyDown={onKeyDown}
            onClick={suggestions.close}
            onBlur={suggestions.close}
            rows={2}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            autoComplete="off"
            placeholder="Close > DMA 200 AND RSI between 50 and 70"
            aria-invalid={mistake !== undefined}
            aria-describedby="query-status"
            aria-keyshortcuts="/ Control+Enter"
            aria-autocomplete="list"
            aria-controls={suggestions.items.length > 0 ? 'suggestions' : undefined}
            aria-activedescendant={suggestions.active >= 0 ? `suggestion-${suggestions.active}` : undefined}
            className="field-sizing-content max-h-60 min-h-14 w-full resize-none bg-surface px-1 py-0.5 font-mono text-[14px] leading-6 outline-none placeholder:text-ink-2"
          />
          <SuggestionBox list={suggestions} />
        </div>
        <Button type="submit" look="primary" title="Ctrl+Enter" className="h-9 px-4 text-sm">
          <Play aria-hidden className="fill-current" />
          Run
          <kbd aria-hidden className="hidden font-sans text-[11px] font-normal opacity-65 sm:inline">
            Ctrl+Enter
          </kbd>
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-1.5 px-3 pb-2.5">
        <Select aria-label="Example queries" value="" onChange={(event) => put(event.target.value)} className="w-40 [&_select]:h-7 [&_select]:text-xs">
          <option value="" disabled>
            Example queries
          </option>
          {EXAMPLES.map((example) => (
            <option key={example}>{example}</option>
          ))}
        </Select>
        <Button look="ghost" className={SMALL} disabled={!draft.canonical || draft.canonical === draft.text} title="Writes the query in its standard form" onClick={() => put(draft.canonical!)}>
          <WandSparkles aria-hidden /> Format query
        </Button>
        <CopyButton look="ghost" className={SMALL} disabled={isEmpty} text={() => draft.text}>
          Copy query
        </CopyButton>
        <Button look="ghost" className={SMALL} disabled={isEmpty} onClick={() => put('')}>
          <Eraser aria-hidden /> Clear
        </Button>
      </div>
      <div id="query-status" aria-live="polite">
        {mistake ? <Mistake text={draft.textOfErrors} error={mistake} onReplace={draft.isRead ? put : undefined} /> : draft.tree && <NoData names={fieldsIn(draft.tree)} fields={fields} />}
      </div>
      <div className="border-t border-line px-3 py-2.5">{children}</div>
    </form>
  );
}

const SMALL = 'h-7 px-2 text-xs [&_svg]:size-3.5';

function SuggestionBox({ list: { items, more, active, take } }: { list: SuggestionList }) {
  if (items.length === 0) return null;
  return (
    <div className="absolute top-full left-0 z-30 w-full max-w-md rounded-lg border border-line-2 bg-raised p-1 shadow-xl shadow-black/10">
      <ul id="suggestions" role="listbox" aria-label="Suggestions">
        {items.map((item, i) => (
          <li
            key={item.label}
            id={`suggestion-${i}`}
            role="option"
            aria-selected={i === active}
            aria-disabled={item.unavailable !== undefined}
            onMouseDown={(event) => event.preventDefault()} // The text keeps the focus.
            onClick={() => take(item)}
            className={cn('flex items-center gap-2 rounded px-2 py-1 text-[13px]', item.unavailable ? 'cursor-not-allowed text-ink-2 opacity-70' : 'cursor-pointer hover:bg-hover', i === active && 'bg-hover')}
          >
            <span className="min-w-0 flex-1 truncate">
              {item.label}
              {item.alias && <span className="text-ink-2"> · {item.alias}</span>}
            </span>
            {item.unavailable ? <Badge>{item.unavailable}</Badge> : <span className="text-[11px] text-ink-2">{item.unit}</span>}
          </li>
        ))}
      </ul>
      {more > 0 && <p className="px-2 py-1 text-[11px] text-ink-2">{more} more. Type on to see them.</p>}
    </div>
  );
}

/** The key / leads to the query from anywhere on the page, except where it is typed into something. */
function useFocusOnSlash(box: { current: HTMLTextAreaElement | null }): void {
  useEffect(() => {
    const listen = (event: globalThis.KeyboardEvent) => {
      const { target } = event;
      if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) return;
      if (target instanceof Element && target.closest('input, textarea, select, [contenteditable], [role=dialog]')) return;
      event.preventDefault();
      box.current?.focus();
      box.current?.setSelectionRange(box.current.value.length, box.current.value.length);
    };
    document.addEventListener('keydown', listen);
    return () => document.removeEventListener('keydown', listen);
  }, [box]);
}

interface MistakeProps {
  text: string;
  error: ApiError;
  /** Puts a proposal in the place of the mistake. */
  onReplace?: (text: string, start: number, end: number) => void;
}

/** What is wrong and where, with a copy of the query in which the place is marked. A click on a proposal corrects it. */
function Mistake({ text, error, onReplace }: MistakeProps) {
  const place = 'position' in error && error.position <= text.length ? { start: error.position, end: error.position + error.length } : undefined;
  const proposals = place ? proposalsIn(error.suggestion ?? '') : [];
  return (
    <div className="space-y-1 border-t border-bad-line bg-bad-wash px-4 py-2.5 text-[13px] text-bad">
      <p>
        <span className="font-semibold">{error.message}</span>{' '}
        {proposals.length > 0 && place ? (
          <>
            Did you mean{' '}
            {proposals.map((proposal, i) => (
              <span key={proposal}>
                {i > 0 && (i === proposals.length - 1 ? ' or ' : ', ')}
                <button type="button" disabled={!onReplace} onClick={() => onReplace?.(proposal, place.start, place.end)} className="rounded font-semibold underline underline-offset-2 hover:no-underline">
                  {proposal}
                </button>
              </span>
            ))}
            ?
          </>
        ) : (
          error.suggestion && sentence(error.suggestion)
        )}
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
