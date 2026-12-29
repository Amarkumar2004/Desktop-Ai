/**
 * BYOK (Bring Your Own API Key) Architecture Type Definitions
 * Strict client-safe metadata models that never expose raw API keys.
 */

export type AiProviderId =
  | 'google_gemini'
  | 'freellmapi'
  | 'groq'
  | 'openrouter'
  | 'nvidia'
  | 'cohere'
  | 'openai'
  | 'anthropic'
  | 'deepseek'
  | 'xai'
  | 'mistral'
  | 'cerebras'
  | 'together'
  | 'fireworks'
  | 'huggingface'
  | 'ollama_cloud'
  | 'vertex_ai'
  | 'custom_openai';

export type ProviderCapability = 'voice' | 'chat' | 'code';

export type ProviderConnectionStatus = 'connected' | 'not_connected' | 'needs_attention';

export interface AiProviderConfig {
  id: AiProviderId;
  name: string;
  /** Who answers and receives the key, as used in a sentence. */
  company: string;
  description: string;
  /** Which of the three request formats the service speaks. */
  dialect: 'openai' | 'gemini' | 'anthropic';
  baseUrl: string;
  /** The user may give another address, for example when the program runs on another port. */
  ownAddress?: boolean;
  /** Where else the program may be on this computer. SUSI looks there when nothing answers at `baseUrl`. */
  otherAddresses?: string[];
  /** What keys of this service look like. Left out when they have no mark of their own. */
  keyForm?: RegExp;
  keyExample: string;
  /** Where the user creates a key. */
  keyPage?: string;
  keyPageLabel?: string;
  /** What can be used there without paying. */
  free?: string;
  /** Nothing there costs money by default, so Auto may use more models than the chosen one. */
  allFree?: boolean;
  /** Good models for demanding work and for short answers, best first. */
  careful: string[];
  quick: string[];
}

/** One model that the user's key can use. */
export interface ProviderModel {
  id: string;
  name?: string;
  free?: boolean;
}

export interface ProviderConnectionMetadata {
  id: string;
  workspaceId: string;
  provider: AiProviderId;
  providerLabel: string;
  displayName?: string;
  maskedKeySuffix: string; // e.g. "••••1234"
  rawKey?: string; // In memory for the authenticated account's BYOK requests.
  baseUrl?: string;
  selectedModel: string;
  availableModels: string[];
  status: ProviderConnectionStatus;
  capabilities: {
    voice: boolean;
    chat: boolean;
    code: boolean;
  };
  createdAt: string;
  lastValidatedAt?: string;
  lastUsedAt?: string;
}

export interface ProviderModelSelection {
  voiceProviderId?: string;
  voiceModel?: string;
  chatProviderId?: string;
  chatModel?: string;
  codeProviderId?: string;
  codeModel?: string;
}

/**
 * Code Assistant Safety Plan Types
 * Code outputs are strictly preview-only until explicit user approval workflows exist.
 */
export interface CodeAssistantRequest {
  prompt: string;
  language?: string;
  context?: string;
  workspaceId: string;
  requireConfirmation: true; // Hard constraint: Write operations require explicit user approval
}

export interface CodeAssistantResponse {
  previewCode: string;
  language: string;
  explanation: string;
  safetyWarning: string;
  status: 'preview_only';
  generatedAt: string;
}
