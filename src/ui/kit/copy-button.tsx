'use client';
import { Copy } from 'lucide-react';
import { useState, type ComponentProps } from 'react';
import { Button } from './controls.tsx';

/** Puts a text into the clipboard and says so. */
export function CopyButton({ text, children, icon = <Copy aria-hidden />, ...props }: { text: () => string; icon?: React.ReactNode } & Omit<ComponentProps<typeof Button>, 'onClick'>) {
  const [state, setState] = useState<'ready' | 'done' | 'failed'>('ready');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text());
      setState('done');
    } catch {
      setState('failed'); // The browser can forbid it.
    }
    setTimeout(() => setState('ready'), 2_500);
  };
  return (
    <Button onClick={copy} {...props}>
      {icon} <span aria-live="polite">{state === 'ready' ? children : state === 'done' ? 'Copied' : 'The browser forbids it'}</span>
    </Button>
  );
}
