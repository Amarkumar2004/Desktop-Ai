import { describe, expect, it } from 'vitest';
import { compatibleOllamaModels, ollamaSetupModels, whatIsMissing } from '../ollamaModels';

describe('Ollama setup recommendations', () => {
  it('selects the biggest model within the detected memory and storage limits', () => {
    expect(compatibleOllamaModels(16, 8, 12).at(-1)?.id).toBe('qwen3.5:9b');
    expect(compatibleOllamaModels(16, 8, 5).at(-1)?.id).toBe('qwen3.5:2b');
    expect(compatibleOllamaModels(16, null, 12).at(-1)?.id).toBe('qwen3.5:4b');
    expect(compatibleOllamaModels(15.7, 4, 9.3).at(-1)?.id).toBe('qwen3.5:4b');
    expect(compatibleOllamaModels(15.7, 4, 3.4).at(-1)?.id).toBe('qwen3.5:0.8b');
    expect(compatibleOllamaModels(8, 12, 12).at(-1)?.id).toBe('qwen3.5:2b');
  });

  it('returns no suggestion for a machine below the minimum resources', () => {
    expect(compatibleOllamaModels(2, 0, 100)).toEqual([]);
    expect(compatibleOllamaModels(16, 8, 1)).toEqual([]);
  });

  it('suggests the strongest model only for a strong graphics card', () => {
    expect(compatibleOllamaModels(31.8, 23.9, 100).at(-1)?.id).toBe('qwen3.5:27b');
    expect(compatibleOllamaModels(31.8, 15.9, 100).at(-1)?.id).toBe('qwen3.5:9b');
  });

  it('says in ordinary sizes why a model does not fit', () => {
    const why = (id: string, ramGiB: number, vramGiB: number | null, freeGiB: number) =>
      whatIsMissing(ollamaSetupModels.find((model) => model.id === id)!, { ramGiB, vramGiB, freeGiB });
    expect(why('qwen3.5:4b', 7.8, null, 50)).toBe('Needs 16 GB of memory');
    expect(why('qwen3.5:9b', 15.7, 4, 50)).toBe('Needs 8 GB of graphics memory');
    expect(why('qwen3.5:27b', 31.8, 8, 50)).toBe('Needs 24 GB of graphics memory');
    expect(why('qwen3.5:4b', 15.7, 4, 2)).toBe('Needs 6 GB of free space');
    expect(why('qwen3.5:4b', 15.7, 4, 50)).toBe('');
  });
});
