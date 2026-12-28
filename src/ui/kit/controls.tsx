'use client';
import { TriangleAlert } from 'lucide-react';
import type { ComponentProps, ReactNode } from 'react';
import { Alert, AlertDescription, AlertTitle } from '../shadcn/alert.tsx';
import { Badge as OriginalBadge } from '../shadcn/badge.tsx';
import { Button as OriginalButton } from '../shadcn/button.tsx';
import { Input as OriginalInput } from '../shadcn/input.tsx';
import { NativeSelect } from '../shadcn/native-select.tsx';
import { cn } from './cn.ts';

/**
 * The parts of shadcn/ui as these pages use them, a little smaller so that more
 * fits on the screen. The originals in ../shadcn stay as they were copied.
 */

export const Button = ({ variant = 'outline', size = 'sm', type = 'button', asChild, ...props }: ComponentProps<typeof OriginalButton>) => (
  // Without a type it would send the form around it. A link, which `asChild` can make of it, has none.
  <OriginalButton variant={variant} size={size} asChild={asChild} {...(!asChild && { type })} {...props} />
);

export const Input = ({ className, ...props }: ComponentProps<typeof OriginalInput>) => <OriginalInput className={cn('h-8 bg-surface px-2.5', className)} {...props} />;

/** The browser's own list, which works with every keyboard, screen reader and phone. `className` gives the width. */
export const Select = ({ className, ...props }: Omit<ComponentProps<typeof NativeSelect>, 'size'>) => (
  <span className={cn('inline-flex min-w-0 *:w-full [&_svg]:right-2', className)}>
    <NativeSelect size="sm" className="truncate bg-surface pr-7 pl-2.5" {...props} />
  </span>
);

const TONES = {
  plain: 'border-line bg-hover text-ink-2',
  warn: 'border-warn-line bg-warn-wash text-warn',
};

export const Badge = ({ tone = 'plain', className, ...props }: Omit<ComponentProps<typeof OriginalBadge>, 'variant'> & { tone?: keyof typeof TONES }) => (
  <OriginalBadge variant="outline" className={cn('shrink rounded px-1.5 py-px text-left text-[11px] leading-4 whitespace-normal', TONES[tone], className)} {...props} />
);

/** A message that must not be missed. Colour never carries it alone, so there is a sign and a title. */
export function Banner({ tone, title, children, className, ...props }: { tone: 'warn' | 'bad'; title: ReactNode } & Omit<ComponentProps<typeof Alert>, 'title' | 'variant'>) {
  return (
    <Alert className={cn('gap-y-1 rounded-md px-3 py-2.5 break-words', tone === 'warn' ? 'border-warn-line bg-warn-wash text-warn' : 'border-bad-line bg-bad-wash text-bad', className)} {...props}>
      <TriangleAlert aria-hidden />
      <AlertTitle className="line-clamp-none font-semibold tracking-normal">{title}</AlertTitle>
      {children && <AlertDescription className="text-current">{children}</AlertDescription>}
    </Alert>
  );
}
