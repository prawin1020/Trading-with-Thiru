'use client';
import { useEffect, useState } from 'react';
import type { ApiError, Query } from '../../api/types.ts';
import type { Condition } from '../../query/ast.ts';
import { useValidation } from '../api.ts';
import { textOf, treeOf } from './edit-tree.ts';

/** The query while it is being written, as text and as a tree. Whichever is changed, the other follows. */
export interface Draft {
  text: string;
  /** Null for an empty query. Undefined while there is none, because the text has a mistake or was not read yet. */
  tree: Query | null | undefined;
  /** What the API finds wrong with the text. */
  errors: ApiError[];
  setText: (text: string) => void;
  setTree: (tree: Condition | null) => void;
}

const PAUSE_MS = 200; // Long enough that a word is not judged in the middle.

export function useDraft(applied: string): Draft {
  const [text, setText] = useState(applied);
  const [built, setBuilt] = useState<{ text: string; tree: Query }>();

  // Another screen was opened, or the Back button pressed.
  const [lastApplied, setLastApplied] = useState(applied);
  if (applied !== lastApplied) {
    setLastApplied(applied);
    setText(applied);
  }

  const { data: answer } = useValidation(useSettled(text, PAUSE_MS));
  const isEmpty = text.trim() === '';
  const read = answer?.valid ? answer.ast : undefined;
  return {
    text,
    // The builder knows its own tree at once, even one that the API will not accept, such as a range that is backwards for a moment.
    tree: isEmpty ? null : built?.text === text ? built.tree : read,
    errors: isEmpty ? [] : (answer?.errors ?? []),
    setText,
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
