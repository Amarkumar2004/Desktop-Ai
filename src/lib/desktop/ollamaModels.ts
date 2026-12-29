/**
 * What the setup offers, from small to large. The older qwen2.5 models of the same size write no
 * usable Hindi, and these do.
 */
export const ollamaSetupModels = [
  { id: 'qwen3.5:0.8b', sizeGB: 1.4, freeGiB: 3, ramGiB: 3.5, vramGiB: 0 },
  { id: 'qwen3.5:2b', sizeGB: 2.7, freeGiB: 5, ramGiB: 7, vramGiB: 0 },
  { id: 'qwen3.5:4b', sizeGB: 3.4, freeGiB: 6, ramGiB: 14, vramGiB: 0 },
  { id: 'qwen3.5:9b', sizeGB: 6.6, freeGiB: 10, ramGiB: 15, vramGiB: 8 },
] as const;

export function compatibleOllamaModels(ramGiB: number, vramGiB: number | null, freeGiB: number | null) {
  return ollamaSetupModels.filter((model) => ramGiB >= model.ramGiB &&
    (vramGiB ?? 0) >= model.vramGiB && (freeGiB === null || freeGiB >= model.freeGiB));
}
