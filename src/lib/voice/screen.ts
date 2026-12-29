/** Looks at the screen once and asks an AI about it. The picture is not kept anywhere. */
import { getStoredProviderConnections, getStoredSelectedModel, hydrateSecureCredentials, packageActiveProvidersPayload } from '@/lib/ai/providerVault';
import { isNativeDesktop } from '@/lib/desktop/DesktopSetupGate';
import { fetchWithDesktopAuth } from '@/lib/security/desktopAuthClient';

/** The desktop program hands over a bitmap. As JPEG it is about thirty times smaller. */
async function asJpeg(bitmap: string): Promise<string> {
  const bytes = Uint8Array.from(atob(bitmap), (letter) => letter.charCodeAt(0));
  const picture = await createImageBitmap(new Blob([bytes], { type: 'image/bmp' }));
  const canvas = document.createElement('canvas');
  canvas.width = picture.width;
  canvas.height = picture.height;
  canvas.getContext('2d')!.drawImage(picture, 0, 0);
  picture.close();
  return canvas.toDataURL('image/jpeg', 0.85).split(',')[1];
}

export async function lookAtScreen(question: string): Promise<string> {
  if (!isNativeDesktop()) return 'Failed. The screen can only be seen in the SUSI app for Windows.';
  let image: string;
  try {
    const { invoke } = await import('@tauri-apps/api/tauri');
    image = await asJpeg(await invoke<string>('look_at_screen'));
  } catch (error) {
    return `Failed. ${typeof error === 'string' ? error : 'The screen could not be read.'}`;
  }
  await hydrateSecureCredentials().catch(() => { /* The keys of this installation may still work. */ });
  const response = await fetchWithDesktopAuth('/api/voice/see', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      image, question,
      selectedModel: getStoredSelectedModel(),
      userProviders: packageActiveProvidersPayload(getStoredProviderConnections().filter((connection) => connection.capabilities.voice && connection.rawKey)),
    }),
    signal: AbortSignal.timeout(60_000),
  });
  const answer = await response.json().catch(() => null) as { seen?: string; error?: string } | null;
  return answer?.seen ? `On the screen: ${answer.seen}` : `Failed. ${answer?.error ?? 'Nobody could look at the picture.'}`;
}
