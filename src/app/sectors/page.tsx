import type { Metadata } from 'next';
import { SectorLeaders } from '../../ui/sectors/sector-leaders.tsx';

export const dynamic = 'force-dynamic'; // The address decides what it shows.
export const metadata: Metadata = { title: 'Sector Leaders' };

export default function Page() {
  return <SectorLeaders />;
}
