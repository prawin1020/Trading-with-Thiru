import type { Metadata } from 'next';
import { Suspense } from 'react';
import { TableSkeleton } from '../../ui/data-table.tsx';
import { Screener } from '../../ui/screener/screener.tsx';

export const metadata: Metadata = { title: 'Screener' };

/** The same for every address. What the address says is read in the browser, so the Back button needs nothing from the server. */
export default function Page() {
  return (
    <Suspense fallback={<TableSkeleton label="Loading the screener" />}>
      <Screener />
    </Suspense>
  );
}
