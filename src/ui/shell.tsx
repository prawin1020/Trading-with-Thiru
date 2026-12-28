'use client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { ApiFailure, useUniverses } from './api.ts';
import { formatDate } from './format.ts';
import { Badge } from './kit/controls.tsx';
import { cn } from './kit/cn.ts';
import { TooltipProvider } from './shadcn/tooltip.tsx';
import { ThemeToggle } from './theme.tsx';

const PAGES = [
  { href: '/screener', name: 'Screener' },
  { href: '/screens', name: 'My Screens' },
  { href: '/sector-leaders', name: 'Sector Leaders' },
  { href: '/fields', name: 'Fields' },
];

export function Shell({ children }: { children: ReactNode }) {
  // A refusal of the API stays one, so only a server that does not answer is asked again.
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: (count, error) => count < 2 && error instanceof ApiFailure && error.status === 0, retryDelay: 400 } } }));
  return (
    <QueryClientProvider client={client}>
      <TooltipProvider delayDuration={200}>
        <Header />
        {children}
      </TooltipProvider>
    </QueryClientProvider>
  );
}

function Header() {
  const path = usePathname();
  const { data } = useUniverses();
  return (
    <header className="flex shrink-0 flex-wrap items-center gap-x-4 border-b border-line bg-surface px-3 sm:h-12 sm:flex-nowrap sm:gap-x-6 sm:px-5">
      <span className="flex h-10 items-center font-semibold tracking-tight">IndiaScreener AI</span>
      <nav aria-label="Pages" className="order-last flex h-9 w-full gap-4 overflow-x-auto text-[13px] font-medium sm:order-none sm:h-full sm:w-auto">
        {PAGES.map(({ href, name }) => (
          <Link key={href} href={href} aria-current={path === href ? 'page' : undefined} className={cn('flex h-full shrink-0 items-center border-b-2 border-transparent pt-0.5 text-ink-2 hover:text-ink', path === href && 'border-ink text-ink')}>
            {name}
          </Link>
        ))}
      </nav>
      <div className="ml-auto flex items-center gap-1.5">
        {data && (
          <p className="flex items-center gap-2 text-[13px] whitespace-nowrap text-ink-2">
            <Badge className="hidden sm:inline-flex">EOD</Badge>
            <span>
              <span className="hidden sm:inline">Prices of </span>
              <span className="font-medium text-ink">{formatDate(data.data_as_of)}</span>
            </span>
          </p>
        )}
        <ThemeToggle />
      </div>
    </header>
  );
}
