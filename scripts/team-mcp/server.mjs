import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

const port = Number(process.env.BURNBOARD_PORT || 4317);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid port');
const server = new McpServer({ name: 'burnboard-team', version: '1.0.0' });
const filters = {
  range: z.enum(['today','week','24h','7d','30d','90d','all']).default('30d'),
  team: z.string().uuid().optional(),
  source: z.enum(['claude','codex','antigravity']).optional(),
  repo: z.enum(['Sonde','Burnboard','Other']).optional(),
  station: z.string().max(40).optional(),
  model: z.string().max(80).optional(),
  subagents: z.boolean().default(true),
};
const annotations = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
async function query(path, args = {}) {
  const url = new URL('http://127.0.0.1:' + port + '/api/pilot' + path);
  for (const [key, value] of Object.entries(args)) {
    if (value !== undefined) url.searchParams.set(key, key === 'subagents' ? Number(value) : value);
  }
  const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw Error('Check sharing access, service and filters');
  const data = await res.json();
  if (data.enabled === false || data.building) throw Error('Sharing disabled or still scanning');
  return data;
}
const output = value => ({ content: [{ type: 'text', text: JSON.stringify(value) }] });
server.registerTool('collector_status', {
  description: 'Show workstation freshness and deduplication status.', inputSchema: {}, annotations,
}, async () => output(await query('')));
if ((await query('').catch(() => null))?.hub) server.registerTool('reporting_teams', {
  description: 'List accessible reporting teams and their IDs for the team filter.', inputSchema: {}, annotations,
}, async () => {
  const status = await query('');
  if (!status.hub) throw Error('Team discovery requires a hub connection.');
  return output(await query('/teams', { list: 1 }));
});
for (const name of ['usage_summary', 'cost_breakdown']) {
  const breakdown = name === 'cost_breakdown';
  server.registerTool(name, {
    description: 'Read combined usage at standard API rates. Includes subagents by default. Check stale stations and unpriced counts.' +
      (breakdown ? ' Group by model, day, repository or station.' : ' Returns totals and providers.'),
    inputSchema: breakdown ? { ...filters, group: z.enum(['model','day','repo','station']).default('model') } : filters,
    annotations,
  }, async args => {
    const { grand, providers, rows, group, start, now, timeZone, pilot, omitted } = await query('/usage', args);
    return output({ grand, providers, start, now, timeZone, pilot, omitted, filters: args,
      ...(breakdown ? { group, rows } : {}) });
  });
}
await server.connect(new StdioServerTransport());
