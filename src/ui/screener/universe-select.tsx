'use client';
import type { UniverseInfo } from '../../api/types.ts';
import { Select } from '../kit/controls.tsx';
import { isSectorIndex, universeLabel } from '../labels.ts';

export function UniverseSelect({ universes, value, onChange, className }: { universes: UniverseInfo[]; value: string; onChange: (id: string) => void; className?: string }) {
  const option = (universe: UniverseInfo) => (
    <option key={universe.id} value={universe.id}>
      {universeLabel(universe)}
      {universe.stale > 0 && ` · ${universe.stale} stale`}
    </option>
  );
  return (
    <Select aria-label="Universe" value={value} onChange={(event) => onChange(event.target.value)} className={className}>
      {!universes.some(({ id }) => id === value) && <option value={value}>{value}</option>}
      <optgroup label="Whole market">{universes.filter(({ id }) => !isSectorIndex(id)).map(option)}</optgroup>
      <optgroup label="Members of one sector index">{universes.filter(({ id }) => isSectorIndex(id)).map(option)}</optgroup>
    </Select>
  );
}
