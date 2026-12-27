export function localOllamaUrl(): string {
  const fallback = 'http://127.0.0.1:11434';
  try {
    const url = new URL(process.env.OLLAMA_BASE_URL || fallback);
    const isLoopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
    if (isLoopback && /^https?:$/.test(url.protocol) && !url.username && !url.password) {
      return url.origin;
    }
  } catch {
    // Use the default Windows Ollama endpoint for invalid local settings.
  }
  return fallback;
}

export async function getLocalOllamaModels(): Promise<string[] | null> {
  try {
    const response = await fetch(`${localOllamaUrl()}/api/tags`, {
      signal: AbortSignal.timeout(2000),
      redirect: 'error',
      cache: 'no-store',
    });
    if (!response.ok) return null;
    const result = await response.json() as { models?: Array<{ name?: unknown }> };
    return Array.isArray(result.models)
      ? result.models.flatMap(({ name }) => typeof name === 'string' && name ? [name] : [])
      : null;
  } catch {
    return null;
  }
}
