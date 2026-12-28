/**
 * Decides which AI providers a request may use, and with which key.
 * Keys sent by the browser stay in memory for the request. They are never stored or logged here.
 */
import { z } from 'zod';
import { AI_PROVIDERS, aiProvider } from '@/data/aiProviders';
import { getLocalOllamaModels, localOllamaUrl } from './localOllama';
import { providerAddress } from './providerAddress';

export interface ProviderPayload {
  apiKey?: string;
  baseUrl?: string;
  selectedModel?: string;
}

/** What the browser sends about the user's AI choice. */
export interface AiAccess {
  /** 'auto', or 'provider:model' as picked in the model menu. */
  selectedModel?: string;
  /** The user's own keys. Auto tries them in this order. */
  userProviders?: Record<string, ProviderPayload>;
  localOnly?: boolean;
  /** Leaves out Ollama on this computer. Looking for it takes a moment when it is not running. */
  onlineOnly?: boolean;
}

export const aiAccessSchema = z.object({
  selectedModel: z.string().max(200).optional(),
  userProviders: z.record(z.string().max(40), z.object({
    apiKey: z.string().max(4_000).optional(),
    baseUrl: z.string().max(500).optional(),
    selectedModel: z.string().max(200).optional(),
  })).optional(),
  localOnly: z.boolean().optional(),
});

export interface RequestProvider {
  id: string;
  name: string;
  apiKey: string;
  baseUrl: string;
  /** Strongest first. The others take over when it is busy. */
  carefulModels: string[];
  /** Fastest first, for short answers. */
  quickModels: string[];
}

/** Keys that whoever runs SUSI may set for everyone, and the model to use with them. */
const SERVER_KEYS: Record<string, { keys: string[]; model?: string }> = {
  google_gemini: { keys: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'], model: 'GEMINI_MODEL' },
  anthropic: { keys: ['ANTHROPIC_API_KEY'], model: 'ANTHROPIC_MODEL' },
  openai: { keys: ['OPENAI_API_KEY'], model: 'OPENAI_MODEL' },
  groq: { keys: ['GROQ_API_KEY'], model: 'GROQ_MODEL' },
  openrouter: { keys: ['OPENROUTER_API_KEY'], model: 'OPENROUTER_MODEL' },
};

/** The key and address for one provider: the user's own, or the one of this server. */
export function resolveCredentials(id: string, userProviders?: Record<string, ProviderPayload>): { apiKey: string; baseUrl: string } {
  if (id === 'ollama') return { apiKey: '', baseUrl: `${localOllamaUrl()}/v1` };
  const own = userProviders?.[id];
  const fromServer = SERVER_KEYS[id]?.keys.map((name) => process.env[name]?.trim()).find(Boolean);
  return { apiKey: own?.apiKey?.trim() || fromServer || '', baseUrl: providerAddress(id, own?.baseUrl) ?? '' };
}

const unique = (models: Array<string | undefined>) => [...new Set(models.filter((model): model is string => Boolean(model?.trim())))];

async function localProvider(wanted?: string): Promise<RequestProvider | null> {
  const models = await getLocalOllamaModels();
  if (!models?.length) return null;
  const model = models.find((name) => name === (wanted || process.env.OLLAMA_MODEL)) ?? models[0];
  return { id: 'ollama', name: 'Ollama on this computer', ...resolveCredentials('ollama'), carefulModels: [model], quickModels: [model] };
}

/** Google's fastest model has its own free limit and answers when the picked one is overloaded. */
const spareModels = (id: string): string[] => id === 'google_gemini' ? aiProvider(id)?.quick.slice(0, 1) ?? [] : [];

function autoProvider(id: string, userProviders?: Record<string, ProviderPayload>): RequestProvider[] {
  const config = aiProvider(id);
  const credentials = resolveCredentials(id, userProviders);
  if (!config || !credentials.apiKey || !credentials.baseUrl) return [];
  const own = userProviders?.[id];
  const chosen = own?.apiKey ? own.selectedModel?.replace(/^models\//, '') : undefined;
  const fromServer = own?.apiKey ? undefined : process.env[SERVER_KEYS[id]?.model ?? ''];
  const provider = { id, name: config.name, ...credentials };
  // Where answers cost money, only the model that the user chose is used.
  if (chosen && !config.allFree && !/[:/]free$/.test(chosen)) return [{ ...provider, carefulModels: [chosen], quickModels: [chosen] }];

  // The recommended model stands for "SUSI decides": strong models for hard work, fast ones for short answers.
  const recommended = config.free ? config.quick[0] : config.careful[0];
  const first = chosen === recommended ? undefined : chosen;
  const carefulModels = unique([fromServer, first, ...config.careful, chosen]);
  const quickModels = unique([first, ...config.quick, chosen, fromServer]);
  return carefulModels.length ? [{ ...provider, carefulModels, quickModels }] : [];
}

/** Lists the providers for one request, best first. A model the user picked is never replaced by another provider. */
export async function providersForRequest(access: AiAccess): Promise<RequestProvider[]> {
  const picked = access.selectedModel && access.selectedModel !== 'auto' ? access.selectedModel : '';
  const localModel = picked.startsWith('ollama:') ? picked.slice('ollama:'.length) : access.userProviders?.ollama?.selectedModel;
  if (access.localOnly || picked.startsWith('ollama:')) {
    const local = await localProvider(localModel);
    return local ? [local] : [];
  }

  const split = picked.indexOf(':');
  if (split > 0) {
    const id = picked.slice(0, split);
    const credentials = resolveCredentials(id, access.userProviders);
    if (!credentials.apiKey || !credentials.baseUrl) return [];
    const models = unique([picked.slice(split + 1).replace(/^models\//, ''), ...spareModels(id)]);
    return [{ id, name: aiProvider(id)?.name ?? id, ...credentials, carefulModels: models, quickModels: models }];
  }

  // The user's own keys in the user's order, then the keys of this server.
  const own = Object.keys(access.userProviders ?? {});
  const providers = unique([...own, ...AI_PROVIDERS.map(({ id }) => id)]).flatMap((id) => autoProvider(id, access.userProviders));
  const local = access.onlineOnly ? null : await localProvider(localModel);
  return local ? [...providers, local] : providers;
}
