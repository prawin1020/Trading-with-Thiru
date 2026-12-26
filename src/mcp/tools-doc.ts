import type { ServerDescription, Tool } from './connection.ts';
import type { ServerId } from './servers.ts';

export interface Discovery {
  server: ServerId;
  url: string;
  discoveredAt: string;
  description: ServerDescription;
  tools: Tool[];
}

export interface Sample {
  server: ServerId;
  tool: string;
  args: Record<string, unknown>;
  capturedAt: string;
  /** Successful data is stored abridged. */
  outcome: { ok: true; data: unknown } | { ok: false; error: string };
}

interface JsonSchema {
  type?: string | string[];
  description?: string;
  default?: unknown;
  enum?: unknown[];
  const?: unknown;
  items?: JsonSchema;
  anyOf?: JsonSchema[];
  oneOf?: JsonSchema[];
  properties?: Record<string, JsonSchema>;
  required?: string[];
  minimum?: number;
  maximum?: number;
  maxItems?: number;
  $ref?: string;
  $defs?: Record<string, JsonSchema>;
}

/** A tool that does not say it is read-only is treated as if it is not. */
export const isReadOnly = (tool: Tool): boolean => tool.annotations?.readOnlyHint === true;

/** Renders the reference section for one server. Pure, so the doc can only contain what was discovered. */
export function renderServer(discovery: Discovery, samples: Sample[]): string {
  const { server, url, discoveredAt, description, tools } = discovery;
  const lines = [
    `## \`${server}\``,
    '',
    `- **Endpoint:** ${url}`,
    `- **Server:** ${description.name} ${description.version}, MCP protocol ${description.protocolVersion ?? 'not reported'}`,
    `- **Tools discovered:** ${tools.length}, on ${discoveredAt}`,
    '',
  ];
  if (description.instructions) lines.push('**Instructions sent by the server:**', '', quote(description.instructions), '');

  lines.push('| Tool | Parameters |', '|---|---|');
  for (const tool of tools) {
    const schema = tool.inputSchema as JsonSchema;
    const params = Object.keys(schema.properties ?? {}).map((name) => (schema.required?.includes(name) ? `**${name}**` : name));
    lines.push(`| [\`${tool.name}\`](#${anchor(server, tool.name)}) | ${params.join(', ') || 'none'} |`);
  }
  lines.push('', 'Bold parameters are required.', '');

  for (const tool of tools) {
    lines.push(...renderTool(server, tool, samples.filter((s) => s.server === server && s.tool === tool.name)));
  }
  return lines.join('\n');
}

function renderTool(server: ServerId, tool: Tool, samples: Sample[]): string[] {
  const schema = tool.inputSchema as JsonSchema;
  const lines = [`<a id="${anchor(server, tool.name)}"></a>`, '', `### \`${tool.name}\``, ''];
  if (!isReadOnly(tool)) {
    lines.push('**Never called by this app:** the server does not mark this tool as read-only.', '');
  }
  if (tool.description) lines.push(quote(tool.description), '');

  const params = Object.entries(schema.properties ?? {});
  if (params.length > 0) {
    lines.push('| Parameter | Type | Required | Default | Description |', '|---|---|---|---|---|');
    for (const [name, param] of params) {
      const required = schema.required?.includes(name) ? 'yes' : 'no';
      const fallback = param.default === undefined ? '' : `\`${cell(JSON.stringify(param.default))}\``;
      lines.push(`| \`${name}\` | ${cell(typeLabel(param, schema.$defs))} | ${required} | ${fallback} | ${cell(param.description ?? '')} |`);
    }
    lines.push('');
  } else {
    lines.push('No parameters.', '');
  }

  if (samples.length === 0 && isReadOnly(tool)) lines.push('*No sample captured.*', '');
  for (const sample of samples) {
    lines.push(`**Sample:** \`${JSON.stringify(sample.args)}\`, captured ${sample.capturedAt}`, '');
    if (sample.outcome.ok) lines.push('```json', JSON.stringify(sample.outcome.data, null, 2), '```', '');
    else lines.push(`Returned an error: \`${sample.outcome.error.replaceAll('`', "'")}\``, '');
  }
  return lines;
}

export function typeLabel(schema: JsonSchema, defs: Record<string, JsonSchema> = {}): string {
  if (schema.$ref) return typeLabel(defs[schema.$ref.split('/').at(-1) ?? ''] ?? {}, defs);
  if (schema.enum) return schema.enum.map((value) => JSON.stringify(value)).join(' | ');
  if (schema.const !== undefined) return JSON.stringify(schema.const);
  const variants = schema.anyOf ?? schema.oneOf;
  if (variants) return variants.map((variant) => typeLabel(variant, defs)).join(' | ');
  if (Array.isArray(schema.type)) return schema.type.join(' | ');
  if (schema.type === 'array') return `${typeLabel(schema.items ?? {}, defs)}[]${schema.maxItems ? ` (max ${schema.maxItems})` : ''}`;
  const range = [schema.minimum !== undefined ? `>= ${schema.minimum}` : '', schema.maximum !== undefined ? `<= ${schema.maximum}` : ''].filter(Boolean);
  return (schema.type ?? 'any') + (range.length ? ` (${range.join(', ')})` : '');
}

/** Long arrays keep two items and say how many were dropped, so samples stay readable. */
export function abridge(value: unknown, keep = 2): unknown {
  if (Array.isArray(value)) {
    const head = value.slice(0, keep).map((item) => abridge(item, keep));
    return value.length > keep ? [...head, `... ${value.length - keep} more`] : head;
  }
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, abridge(v, keep)]));
  }
  return value;
}

const anchor = (server: string, tool: string) => `${server}-${tool}`;
const quote = (text: string) => text.trim().split('\n').map((line) => `> ${line}`.trimEnd()).join('\n');
const cell = (text: string) => text.replaceAll('|', '\\|').replace(/\s*\n\s*/g, ' ').trim();
