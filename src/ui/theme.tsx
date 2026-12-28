'use client';
import { Monitor, Moon, Sun } from 'lucide-react';
import { useEffect } from 'react';
import { Button } from './kit/controls.tsx';
import { useMedia } from './kit/use-media.ts';
import { readStored, useStored } from './kit/use-stored.ts';

type Theme = 'system' | 'light' | 'dark';
const NEXT: Record<Theme, Theme> = { system: 'light', light: 'dark', dark: 'system' };
const SIGN = { system: Monitor, light: Sun, dark: Moon };
const NAME = { system: 'as the system', light: 'light', dark: 'dark' };

function useTheme(): [Theme, (theme: Theme) => void] {
  const [stored, store] = useStored('theme');
  return [stored === 'light' || stored === 'dark' ? stored : 'system', (theme) => store(theme === 'system' ? null : theme)];
}

/** Whether the page is dark now. A canvas does not follow the colours of the page by itself. */
export function useIsDark(): boolean {
  const [theme] = useTheme();
  const isSystemDark = useMedia('(prefers-color-scheme: dark)');
  return theme === 'dark' || (theme === 'system' && isSystemDark);
}

/** Runs before the page is drawn, so that it never flashes in the wrong colours. */
export const THEME_SCRIPT = `try{const t=localStorage.getItem('theme');if(t==='light'||t==='dark')document.documentElement.dataset.theme=t}catch{}`;

export function ThemeToggle() {
  const [theme, setTheme] = useTheme();
  useEffect(() => {
    // Not `theme` itself: while the page starts, that is still what the server assumed, and the page would flash.
    const stored = readStored('theme');
    if (stored) document.documentElement.dataset.theme = stored;
    else delete document.documentElement.dataset.theme;
  }, [theme]);
  const Sign = SIGN[theme];
  return (
    <Button variant="ghost" size="icon-sm" onClick={() => setTheme(NEXT[theme])} aria-label={`Colours: ${NAME[theme]}. Change to ${NAME[NEXT[theme]]}`} title={`Colours: ${NAME[theme]}`} className="text-muted-foreground">
      <Sign />
    </Button>
  );
}
