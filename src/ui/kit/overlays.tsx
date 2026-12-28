'use client';
import { X } from 'lucide-react';
import { Dialog as RadixDialog, DropdownMenu, Popover as RadixPopover, Tooltip as RadixTooltip } from 'radix-ui';
import { useRef, type ComponentProps, type ReactElement, type ReactNode } from 'react';
import { cn } from './cn.ts';

const panel = 'z-40 rounded-lg border border-line-2 bg-raised text-ink shadow-xl shadow-black/10';

export function Popover({ trigger, label, children, className, ...props }: { trigger: ReactElement; label: string; children: ReactNode; className?: string } & Pick<ComponentProps<typeof RadixPopover.Root>, 'open' | 'onOpenChange'>) {
  return (
    <RadixPopover.Root {...props}>
      <RadixPopover.Trigger asChild>{trigger}</RadixPopover.Trigger>
      <RadixPopover.Portal>
        <RadixPopover.Content aria-label={label} align="start" sideOffset={6} collisionPadding={12} className={cn(panel, 'max-w-[calc(100vw-24px)]', className)}>
          {children}
        </RadixPopover.Content>
      </RadixPopover.Portal>
    </RadixPopover.Root>
  );
}

export const TooltipProvider = RadixTooltip.Provider;

/** Opens beside its line and not over the next one, so that a list stays readable. */
export function Tooltip({ children, text }: { children: ReactElement; text: ReactNode }) {
  return (
    <RadixTooltip.Root>
      <RadixTooltip.Trigger asChild>{children}</RadixTooltip.Trigger>
      <RadixTooltip.Portal>
        <RadixTooltip.Content side="right" sideOffset={10} collisionPadding={12} className="z-50 max-w-72 rounded-md bg-ink px-2.5 py-1.5 text-xs text-page">
          {text}
        </RadixTooltip.Content>
      </RadixTooltip.Portal>
    </RadixTooltip.Root>
  );
}

interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  className?: string;
}

/** Gives the focus back to where it was. Radix does so only for a dialog with a button of its own, and ours open from the address or a row. */
function useFocusReturn() {
  const before = useRef<Element | null>(null);
  return {
    onOpenAutoFocus: () => {
      before.current = document.activeElement;
    },
    onCloseAutoFocus: (event: Event) => {
      event.preventDefault();
      if (before.current instanceof HTMLElement && before.current.isConnected) before.current.focus();
    },
  };
}

export function Dialog({ open, onOpenChange, title, description, children, className }: DialogProps) {
  const focus = useFocusReturn();
  return (
    <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="fixed inset-0 z-40 bg-black/30" />
        <RadixDialog.Content {...focus} {...(!description && { 'aria-describedby': undefined })} className={cn(panel, 'fixed top-1/2 left-1/2 w-[min(28rem,calc(100vw-24px))] -translate-1/2 p-5', className)}>
          <RadixDialog.Title className="text-base font-semibold">{title}</RadixDialog.Title>
          {description && <RadixDialog.Description className="mt-1 text-[13px] text-ink-2">{description}</RadixDialog.Description>}
          {children}
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}

/** A panel at the edge of the window. On a phone it covers it. */
export function Drawer({ open, onOpenChange, title, description, children, side = 'right', className }: DialogProps & { side?: 'left' | 'right' }) {
  const focus = useFocusReturn();
  return (
    <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="fixed inset-0 z-30 bg-black/30" />
        <RadixDialog.Content
          {...focus}
          {...(!description && { 'aria-describedby': undefined })}
          className={cn('fixed inset-y-0 z-30 flex w-full flex-col overflow-y-auto border-line-2 bg-surface text-ink shadow-xl shadow-black/20', side === 'right' ? 'right-0 border-l sm:max-w-[640px]' : 'left-0 border-r sm:max-w-[340px]', className)}
        >
          <div className="sticky top-0 z-10 flex items-start gap-3 border-b border-line bg-surface px-4 py-3 sm:px-5">
            <div className="min-w-0 flex-1">
              <RadixDialog.Title className="text-base font-semibold">{title}</RadixDialog.Title>
              {description && <RadixDialog.Description className="text-[13px] text-ink-2">{description}</RadixDialog.Description>}
            </div>
            <RadixDialog.Close aria-label="Close" className="-mr-1 rounded-md p-1.5 text-ink-2 hover:bg-hover hover:text-ink">
              <X className="size-4" />
            </RadixDialog.Close>
          </div>
          {children}
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}

export function Menu({ trigger, children }: { trigger: ReactElement; children: ReactNode }) {
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>{trigger}</DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={4} collisionPadding={12} className={cn(panel, 'min-w-36 p-1')}>
          {children}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

export const MenuItem = ({ className, ...props }: ComponentProps<typeof DropdownMenu.Item>) => (
  <DropdownMenu.Item className={cn('flex cursor-pointer items-center rounded px-2.5 py-1.5 text-[13px] outline-none data-[highlighted]:bg-hover', className)} {...props} />
);
