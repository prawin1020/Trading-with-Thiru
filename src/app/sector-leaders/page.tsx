import type { Metadata } from 'next';
import { Suspense } from 'react';
import { TableSkeleton } from '../../ui/data-table.tsx';
import { SectorLeaders } from '../../ui/sectors/sector-leaders.tsx';

export const metadata: Metadata = { title: 'Sector Leaders' };

export default function Page() {
  return (
    <Suspense fallback={<TableSkeleton label="Loading the sectors" />}>
      <SectorLeaders />
    </Suspense>
  );
}
