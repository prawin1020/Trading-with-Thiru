import type { ToolName } from '../mcp/nse.ts';
import type { ServerId } from '../mcp/servers.ts';

/** One representative call per tool, used by `npm run discover -- --samples`. */
export const SAMPLE_CALLS: { [S in ServerId]: Partial<Record<ToolName<S>, Record<string, unknown>>> } = {
  'nse-bhavcopy': {},
  'cm-market': {},
};
