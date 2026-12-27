/** Decides where a key may be sent. */
import { aiProvider } from '@/data/aiProviders';

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);
const CLOUD_METADATA = new Set(['169.254.169.254', '[fd00:ec2::254]', 'metadata.google.internal', 'instance-data', '100.100.100.200']);

/** Own addresses are safe only where SUSI runs on the user's computer. On a shared server they would reach into its network. */
export const runsOnOwnComputer = (): boolean => process.env.SUSI_MANAGED_DESKTOP === '1' || process.env.NODE_ENV === 'development';

export function isLoopback(address: string): boolean {
  try {
    return LOOPBACK.has(new URL(address).hostname);
  } catch {
    return false;
  }
}

/** Encrypted, or on this computer, and without anything hidden in it. */
function safeAddress(raw: string): string | null {
  try {
    const url = new URL(raw);
    const local = LOOPBACK.has(url.hostname);
    if (url.username || url.password || url.search || url.hash || CLOUD_METADATA.has(url.hostname.toLowerCase())) return null;
    if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) return null;
    return url.href.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

/** The address of a service, or null when it must not be used. Services with a fixed address ignore any other one. */
export function providerAddress(id: string, own?: string): string | null {
  const provider = aiProvider(id);
  if (!provider) return null;
  if (!provider.ownAddress) return provider.baseUrl;
  return runsOnOwnComputer() ? safeAddress(own?.trim() || provider.baseUrl) : null;
}
