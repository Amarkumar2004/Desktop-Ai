export const ollamaSetupModels = [
  { id: 'qwen2.5:0.5b', sizeGB: 0.4, freeGiB: 2, ramGiB: 3.5, vramGiB: 0 },
  { id: 'qwen2.5:1.5b', sizeGB: 1, freeGiB: 4, ramGiB: 7, vramGiB: 0 },
  { id: 'qwen2.5:3b', sizeGB: 1.9, freeGiB: 6, ramGiB: 14, vramGiB: 0 },
  { id: 'qwen2.5:7b', sizeGB: 4.7, freeGiB: 10, ramGiB: 15, vramGiB: 6 },
] as const;

export function compatibleOllamaModels(ramGiB: number, vramGiB: number | null, freeGiB: number | null) {
  return ollamaSetupModels.filter((model) => ramGiB >= model.ramGiB &&
    (vramGiB ?? 0) >= model.vramGiB && (freeGiB === null || freeGiB >= model.freeGiB));
}
