'use client';
import { useEffect, useState } from 'react';
import type { ApiError, Query } from '../../api/types.ts';
import type { Condition } from '../../query/ast.ts';
import { useValidation } from '../api.ts';
import { textOf, treeOf } from './edit-tree.ts';

/** The query while it is being written, as text and as a tree. Whichever is changed, the other follows. */
export interface Draft {
  text: string;
  /** Null for an empty query. Undefined while there is none, because the text has a mistake. */
  tree: Query | null | undefined;
  /** Whether the tree and the errors are about the text as it stands. For a moment after typing they are about the one before. */
  isRead: boolean;
  /** What the API finds wrong, and with which text. */
  errors: ApiError[];
  textOfErrors: string;
  /** The query in its standard form. Undefined while the text cannot be read. */
  canonical: string | undefined;
  setText: (text: string) => void;
  /** Has a text read at once that was not typed letter by letter, such as an example. */
  readNow: (text: string) => void;
  setTree: (tree: Condition | null) => void;
}

const PAUSE_MS = 400; // Long enough that a word is not judged in the middle.

export function useDraft(applied: string): Draft {
  const [text, setText] = useState(applied);
  const [built, setBuilt] = useState<{ text: string; tree: Query }>();

  // Another screen was opened, or the Back button pressed.
  const [lastApplied, setLastApplied] = useState(applied);
  if (applied !== lastApplied) {
    setLastApplied(applied);
    setText(applied);
  }

  const [urgent, setUrgent] = useState<string>();
  const settled = useSettled(text, PAUSE_MS);
  const { data: answer } = useValidation(urgent === text ? text : settled);
  const isEmpty = text.trim() === '';
  const isBuilt = built?.text === text;
  return {
    text,
    // The builder knows its own tree at once, even one that the API will not accept, such as a range that is backwards for a moment.
    tree: isEmpty ? null : isBuilt ? built.tree : answer?.valid ? answer.ast : undefined,
    isRead: isEmpty || isBuilt || answer?.query === text,
    errors: isEmpty ? [] : (answer?.errors ?? []),
    textOfErrors: answer?.query ?? text,
    canonical: answer?.query === text ? (answer.query_canonical ?? undefined) : undefined,
    setText,
    readNow: setUrgent,
    setTree: (node) => {
      const tree = node && treeOf(node);
      const written = tree ? textOf(tree) : '';
      setBuilt(tree ? { text: written, tree } : undefined);
      setText(written);
    },
  };
}

/** The value, once it has not changed for a while. */
function useSettled<T>(value: T, pause: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), pause);
    return () => clearTimeout(timer);
  }, [value, pause]);
  return settled;
}
