/** What a PC has, in GiB. Null means that it is not known, or that there is no graphics card. */
export interface PcSize { ramGiB: number; vramGiB: number | null; freeGiB: number | null }

/**
 * What the setup offers, from small to large. The older qwen2.5 models of the same size write no
 * usable Hindi, and these do.
 */
export const ollamaSetupModels = [
  { id: 'qwen3.5:0.8b', text: 'Tiny. Short and simple answers.', sizeGB: 1.3, freeGiB: 3, ramGiB: 3.5, vramGiB: 0 },
  { id: 'qwen3.5:2b', text: 'Small and fast. Simple questions.', sizeGB: 2.7, freeGiB: 5, ramGiB: 7, vramGiB: 0 },
  { id: 'qwen3.5:4b', text: 'Good for chat and short texts.', sizeGB: 3.3, freeGiB: 6, ramGiB: 14, vramGiB: 0 },
  { id: 'qwen3.5:9b', text: 'Better answers and small programs.', sizeGB: 6.6, freeGiB: 10, ramGiB: 15, vramGiB: 8 },
  { id: 'qwen3.5:27b', text: 'The strongest one here.', sizeGB: 17.5, freeGiB: 22, ramGiB: 30, vramGiB: 22 },
] as const;

export type OllamaSetupModel = (typeof ollamaSetupModels)[number];

/** Ollama itself: the file that is downloaded, and the room that it needs on the drive. */
export const OLLAMA = { downloadGB: 2.1, freeGiB: 6 };

/** The limits lie a little below the sizes in which memory is sold, because a PC keeps some of it for itself. */
const SOLD = [4, 8, 16, 24, 32];
const sold = (gib: number) => SOLD.find((size) => size >= gib) ?? gib;

/** Why a model does not fit this PC. Empty if it fits. */
export function whatIsMissing(model: OllamaSetupModel, { ramGiB, vramGiB, freeGiB }: PcSize): string {
  if (ramGiB < model.ramGiB) return `Needs ${sold(model.ramGiB)} GB of memory`;
  if ((vramGiB ?? 0) < model.vramGiB) return `Needs ${sold(model.vramGiB)} GB of graphics memory`;
  if (freeGiB !== null && freeGiB < model.freeGiB) return `Needs ${model.freeGiB} GB of free space`;
  return '';
}

export const compatibleOllamaModels = (ramGiB: number, vramGiB: number | null, freeGiB: number | null) =>
  ollamaSetupModels.filter((model) => !whatIsMissing(model, { ramGiB, vramGiB, freeGiB }));
