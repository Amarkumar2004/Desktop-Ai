import type { Agent, AgentStatus, AgentId } from '@/types/dashboard';
import { INITIAL_AGENTS } from '@/data/initialData';
import { getSignedInSupabaseContext } from '@/backend/supabase/requestContext';

const AGENT_STATUSES: Record<string, AgentStatus> = {
  online: 'Online',
  busy: 'Busy',
  working: 'Busy',
  ready: 'Idle',
  error: 'Offline',
  idle: 'Idle',
  offline: 'Offline',
};

let browserAgentOwner: string | null = null;
let cachedAgents: Agent[] = [];
let agentRowIds = new Map<AgentId, string>();

export function setBrowserAgentOwner(owner: string | null): void {
  if (browserAgentOwner === owner) return;
  browserAgentOwner = owner;
  agentRowIds.clear();
  saveStoredAgents([]);
}

export function getStoredAgents(): Agent[] {
  return cachedAgents;
}

export function saveStoredAgents(agents: Agent[]): void {
  if (typeof window === 'undefined') return;
  cachedAgents = agents;
  window.dispatchEvent(new CustomEvent('susi-agents-updated'));
}

export async function getAgents(): Promise<Agent[]> {
  const context = await getSignedInSupabaseContext();
  if (!context) return [];
  const { data, error } = await context.supabase.from('agents').select('id,name,role,status')
    .order('created_at');
  if (error) throw new Error('Could not load workspace agent records.');
  if (typeof window !== 'undefined' && browserAgentOwner !== context.userId) return [];

  const agents = new Map<AgentId, Agent>();
  const rowIds = new Map<AgentId, string>();
  for (const row of data ?? []) {
    const key = row.id.split(':').at(-1)?.toLowerCase();
    const definition = INITIAL_AGENTS.find((agent) => agent.id === key);
    if (!definition || agents.has(definition.id)) continue;
    agents.set(definition.id, {
      ...definition,
      name: row.name || definition.name,
      role: row.role || definition.role,
      status: AGENT_STATUSES[row.status] ?? 'Offline',
    });
    rowIds.set(definition.id, row.id);
  }
  if (typeof window !== 'undefined') agentRowIds = rowIds;
  const result = [...agents.values()];
  saveStoredAgents(result);
  return result;
}

export async function updateAgentStatus(
  agentId: string,
  status: AgentStatus,
  currentTask?: string,
): Promise<Agent | null> {
  const owner = browserAgentOwner;
  const agent = getStoredAgents().find((entry) =>
    [entry.id, entry.name.toLowerCase()].includes(agentId.toLowerCase()));
  if (!agent) return null;
  const rowId = agentRowIds.get(agent.id);
  const context = await getSignedInSupabaseContext();
  if (!rowId || !context || context.userId !== owner || owner !== browserAgentOwner) return null;
  const dbStatus = { Online: 'ready', Busy: 'working', Idle: 'idle', Offline: 'offline' } as const;
  const { data, error } = await context.supabase.from('agents').update({ status: dbStatus[status] })
    .eq('id', rowId).select('id').maybeSingle();
  if (owner !== browserAgentOwner) return null;
  if (error || !data) throw new Error('Could not update the workspace agent.');
  const updated = { ...agent, status, currentTask: currentTask ?? agent.currentTask };
  saveStoredAgents(getStoredAgents().map((entry) => entry.id === agent.id ? updated : entry));
  return updated;
}

export async function getAgentById(id: AgentId): Promise<Agent | undefined> {
  const agents = await getAgents();
  return agents.find((a) => a.id.toLowerCase() === id.toLowerCase());
}
