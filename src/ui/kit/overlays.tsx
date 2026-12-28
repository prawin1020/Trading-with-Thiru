'use client';
import { useRef, type ComponentProps, type ReactElement, type ReactNode } from 'react';
import { Dialog as OriginalDialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../shadcn/dialog.tsx';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '../shadcn/dropdown-menu.tsx';
import { Popover as OriginalPopover, PopoverContent, PopoverTrigger } from '../shadcn/popover.tsx';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '../shadcn/sheet.tsx';
import { Tooltip as OriginalTooltip, TooltipContent, TooltipTrigger } from '../shadcn/tooltip.tsx';
import { cn } from './cn.ts';

/** What opens above the page, put together from the parts of shadcn/ui. */

export function Popover({ trigger, label, children, className, ...props }: { trigger: ReactElement; label: string; children: ReactNode; className?: string } & Pick<ComponentProps<typeof OriginalPopover>, 'open' | 'onOpenChange'>) {
  return (
    <OriginalPopover {...props}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent aria-label={label} align="start" sideOffset={6} collisionPadding={12} className={cn('w-auto max-w-[calc(100vw-24px)] p-0', className)}>
        {children}
      </PopoverContent>
    </OriginalPopover>
  );
}

/** Opens beside its line and not over the next one, so that a list stays readable. */
export const Tooltip = ({ children, text }: { children: ReactElement; text: ReactNode }) => (
  <OriginalTooltip>
    <TooltipTrigger asChild>{children}</TooltipTrigger>
    <TooltipContent side="right" sideOffset={4} collisionPadding={12} className="max-w-72">
      {text}
    </TooltipContent>
  </OriginalTooltip>
);

interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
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

export function Dialog({ open, onOpenChange, title, description, children }: DialogProps) {
  const focus = useFocusReturn();
  return (
    <OriginalDialog open={open} onOpenChange={onOpenChange}>
      <DialogContent {...focus} {...(!description && { 'aria-describedby': undefined })} className="p-5 sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="text-base">{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        {children}
      </DialogContent>
    </OriginalDialog>
  );
}

/** A panel at the edge of the window. On a phone it covers it. Its heading and the button to close it stay in sight. */
export function Drawer({ open, onOpenChange, title, description, children, side = 'right' }: DialogProps & { side?: 'left' | 'right' }) {
  const focus = useFocusReturn();
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side={side} {...focus} {...(!description && { 'aria-describedby': undefined })} className={cn('w-full gap-0', side === 'right' ? 'sm:max-w-[640px]' : 'sm:max-w-[340px]')}>
        <SheetHeader className="border-b py-3 pr-12 sm:pl-5">
          <SheetTitle className="text-base">{title}</SheetTitle>
          {description && <SheetDescription>{description}</SheetDescription>}
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
      </SheetContent>
    </Sheet>
  );
}

export const Menu = ({ trigger, children }: { trigger: ReactElement; children: ReactNode }) => (
  <DropdownMenu>
    <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
    <DropdownMenuContent align="end" collisionPadding={12}>
      {children}
    </DropdownMenuContent>
  </DropdownMenu>
);

export const MenuItem = DropdownMenuItem;
