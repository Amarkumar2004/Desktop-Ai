import { afterEach, describe, expect, it, vi } from 'vitest';
import { ToolExecutor } from '../ToolExecutor';

describe('Opening a link in the Windows app', () => {
  afterEach(() => vi.unstubAllGlobals());

  const executeWith = (invoke: (...args: unknown[]) => Promise<unknown>) => {
    const open = vi.fn();
    vi.stubGlobal('window', { __TAURI__: { invoke }, open });
    return { open, result: new ToolExecutor().execute('OPEN_URL', { url: 'https://example.com' }) };
  };

  it('does not go around a refusal of the PC permissions', async () => {
    const { open, result } = executeWith(vi.fn().mockRejectedValue('Enable this PC control category in Desktop Setup.'));
    expect(await result).toEqual({ success: false, message: 'Enable this PC control category in Desktop Setup.' });
    expect(open).not.toHaveBeenCalled();
  });

  it('opens it once when it is allowed', async () => {
    const invoke = vi.fn().mockResolvedValue({ success: true, message: 'Opened' });
    const { open, result } = executeWith(invoke);
    expect((await result).success).toBe(true);
    expect(invoke).toHaveBeenCalledOnce();
    expect(open).not.toHaveBeenCalled();
  });
});
