import { describe, expect, it } from 'vitest';
import { compatibleOllamaModels } from '../ollamaModels';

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
});
