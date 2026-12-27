import { afterEach, describe, it, expect, vi } from 'vitest';
import { AudioQueue } from '../AudioQueue';

describe('AudioQueue Interruption Safety & Lifecycle', () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  function speech(speak: (utterance: SpeechSynthesisUtterance) => void) {
    vi.stubGlobal('window', { speechSynthesis: { getVoices: () => [], speak, cancel: vi.fn() } });
    vi.stubGlobal('SpeechSynthesisUtterance', class { constructor(public text: string) {} });
  }

  it('drains after a browser speech interruption and accepts the next reply', async () => {
    const speak = vi.fn((utterance: SpeechSynthesisUtterance) => {
      if (utterance.text === 'first') utterance.onerror?.call(utterance, { error: 'interrupted' } as SpeechSynthesisErrorEvent);
      else utterance.onend?.call(utterance, {} as SpeechSynthesisEvent);
    });
    speech(speak);
    const queue = new AudioQueue();
    const done = new Promise<void>((resolve) => queue.onQueueEmpty(resolve));
    queue.enqueue({ id: '1', text: 'first', synthesizer: async () => null });
    queue.enqueue({ id: '2', text: 'next', synthesizer: async () => null });
    await done;
    expect(queue.isBusy()).toBe(false);
    expect(speak).toHaveBeenCalledTimes(2);
  });

  it('never plays a late synthesis result after clear or corrupts a new reply', async () => {
    const speak = vi.fn((utterance: SpeechSynthesisUtterance) => utterance.onend?.call(utterance, {} as SpeechSynthesisEvent));
    speech(speak);
    let finish!: (value: null) => void;
    const queue = new AudioQueue();
    queue.enqueue({ id: 'old', text: 'old reply', synthesizer: () => new Promise((resolve) => { finish = resolve; }) });
    await Promise.resolve();
    queue.clear();
    const done = new Promise<void>((resolve) => queue.onQueueEmpty(resolve));
    queue.enqueue({ id: 'new', text: 'new reply', synthesizer: async () => null });
    await done;
    finish(null);
    await Promise.resolve();
    expect(speak).toHaveBeenCalledOnce();
    expect(speak.mock.calls[0][0].text).toBe('new reply');
    expect(queue.isBusy()).toBe(false);
  });

  it('falls back and drains when synthesis never settles', async () => {
    vi.useFakeTimers();
    const speak = vi.fn((utterance: SpeechSynthesisUtterance) => utterance.onend?.call(utterance, {} as SpeechSynthesisEvent));
    speech(speak);
    const queue = new AudioQueue();
    queue.enqueue({ id: 'hung', text: 'still works', synthesizer: () => new Promise(() => {}) });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(speak).toHaveBeenCalledOnce();
    expect(queue.isBusy()).toBe(false);
  });

  it('recovers when browser speech never emits end or error', async () => {
    vi.useFakeTimers();
    speech(vi.fn());
    const queue = new AudioQueue();
    queue.enqueue({ id: 'hung speech', text: 'hello', synthesizer: async () => null });
    await vi.advanceTimersByTimeAsync(3000);
    expect(queue.isBusy()).toBe(false);
    expect(window.speechSynthesis.cancel).toHaveBeenCalledOnce();
  });

  it('initializes queue in non-busy state', () => {
    const aq = new AudioQueue();
    expect(aq.isBusy()).toBe(false);
  });

  it('handles intentional queue clearance without throwing', () => {
    const aq = new AudioQueue();
    aq.enqueue({
      id: 'test-1',
      text: 'Test phrase',
      synthesizer: async () => null,
    });
    expect(aq.isBusy()).toBe(true);

    aq.clear();
    expect(aq.isBusy()).toBe(false);
  });

  it('speaks Roman Hinglish with installed English voice when Hindi is unavailable offline', async () => {
    const cloudVoice = { lang: 'hi-IN', localService: false };
    const installedVoice = { lang: 'en-US', localService: true };
    const speak = vi.fn((utterance: SpeechSynthesisUtterance) => {
      utterance.onend?.call(utterance, {} as SpeechSynthesisEvent);
    });
    vi.stubGlobal('window', { speechSynthesis: { getVoices: () => [cloudVoice, installedVoice], speak } });
    vi.stubGlobal('SpeechSynthesisUtterance', class {
      constructor(public text: string) {}
    });
    const queue = new AudioQueue();
    await new Promise<void>((resolve) => {
      queue.onQueueEmpty(resolve);
      queue.enqueue({
        id: 'offline-hinglish',
        text: 'Haan, thoda break le lo.',
        language: 'hi-IN',
        localVoiceOnly: true,
        synthesizer: async () => null,
      });
    });
    expect(speak).toHaveBeenCalledOnce();
    expect(speak.mock.calls[0][0]).toMatchObject({ voice: installedVoice, lang: 'en-US' });
  });
});
