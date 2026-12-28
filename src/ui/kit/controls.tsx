'use client';
import { Check, ChevronDown, TriangleAlert } from 'lucide-react';
import { Checkbox as RadixCheckbox } from 'radix-ui';
import type { ComponentProps, ReactNode } from 'react';
import { cn } from './cn.ts';

const LOOKS = {
  primary: 'bg-ink text-page hover:opacity-85 border border-transparent',
  outline: 'bg-surface text-ink border border-line-2 hover:bg-hover',
  ghost: 'text-ink-2 hover:bg-hover hover:text-ink border border-transparent',
  danger: 'bg-surface text-bad border border-bad-line hover:bg-bad-wash',
};

/** For a link that looks like a button too. */
export const buttonLook = (look: keyof typeof LOOKS, className?: string): string =>
  cn('inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-md px-3 text-[13px] font-medium whitespace-nowrap transition-colors disabled:opacity-45 [&_svg]:size-4', LOOKS[look], className);

export function Button({ look = 'outline', className, type = 'button', ...props }: ComponentProps<'button'> & { look?: keyof typeof LOOKS }) {
  return <button type={type} className={buttonLook(look, className)} {...props} />;
}

export const inputLook = 'h-8 rounded-md border border-line-2 bg-surface px-2.5 text-[13px] text-ink placeholder:text-ink-2 disabled:opacity-60';

export const Input = ({ className, ...props }: ComponentProps<'input'>) => <input className={cn(inputLook, className)} {...props} />;

/** The browser's own list, which works with every keyboard, screen reader and phone. */
export function Select({ className, children, ...props }: ComponentProps<'select'>) {
  return (
    <span className={cn('relative inline-flex min-w-0', className)}>
      <select className={cn(inputLook, 'w-full min-w-0 appearance-none truncate pr-7 hover:bg-hover')} {...props}>
        {children}
      </select>
      <ChevronDown aria-hidden className="pointer-events-none absolute top-2 right-2 size-4 text-ink-2" />
    </span>
  );
}

export function Checkbox({ className, ...props }: ComponentProps<typeof RadixCheckbox.Root>) {
  return (
    <RadixCheckbox.Root className={cn('flex size-4 shrink-0 items-center justify-center rounded border border-line-2 bg-surface text-on-accent disabled:opacity-50 data-[state=checked]:border-accent data-[state=checked]:bg-accent', className)} {...props}>
      <RadixCheckbox.Indicator>
        <Check className="size-3" strokeWidth={3} />
      </RadixCheckbox.Indicator>
    </RadixCheckbox.Root>
  );
}

const TONES = {
  plain: 'border-line bg-hover text-ink-2',
  warn: 'border-warn-line bg-warn-wash text-warn',
  accent: 'border-transparent bg-accent-wash text-accent',
};

export const Badge = ({ tone = 'plain', className, ...props }: ComponentProps<'span'> & { tone?: keyof typeof TONES }) => (
  <span className={cn('inline-flex items-center rounded border px-1.5 py-px text-[11px] leading-4 font-medium', TONES[tone], className)} {...props} />
);

/** A message that must not be missed. Colour never carries it alone, so there is a sign and a title. */
export function Banner({ tone, title, children, className, ...props }: { tone: 'warn' | 'bad'; title: ReactNode } & Omit<ComponentProps<'div'>, 'title'>) {
  return (
    <div className={cn('flex gap-2.5 rounded-md border px-3 py-2.5 text-[13px]', tone === 'warn' ? 'border-warn-line bg-warn-wash text-warn' : 'border-bad-line bg-bad-wash text-bad', className)} {...props}>
      <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0 space-y-1 break-words">
        <p className="font-semibold">{title}</p>
        {children}
      </div>
    </div>
  );
}
