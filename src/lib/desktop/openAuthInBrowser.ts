export async function openAuthInBrowser(page: 'signup' | 'recovery' | 'google', flow?: string) {
  const { invoke } = await import('@tauri-apps/api/tauri');
  await invoke('open_auth_in_browser', { page, flow });
}
