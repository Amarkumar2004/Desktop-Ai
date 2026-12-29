/** Whether SUSI is listening or talking right now. The music of Agent Town gets quiet meanwhile. */
let talking = false;
const listeners = new Set<(now: boolean) => void>();

export function setTalking(now: boolean): void {
  if (now === talking) return;
  talking = now;
  listeners.forEach((listener) => listener(now));
}

/** Tells the present state at once, and every change after that. */
export function followTalking(listener: (now: boolean) => void): () => void {
  listener(talking);
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
