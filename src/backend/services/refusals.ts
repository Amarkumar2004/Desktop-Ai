import { createHash } from 'node:crypto';

const REST_MS = 10 * 60_000;

/**
 * Remembers which service refused which key, for example because its free limit is used up.
 * Without this every spoken sentence would first wait for the same refusal again.
 */
export class Refusals {
  private readonly times = new Map<string, number>();

  /** When it is worth asking again. Zero when nothing is known. */
  until(service: string, key: string): number {
    return this.times.get(this.name(service, key)) ?? 0;
  }

  rests(service: string, key: string): boolean {
    return this.until(service, key) > Date.now();
  }

  remember(service: string, key: string, restMs = REST_MS): void {
    this.times.set(this.name(service, key), Date.now() + Math.min(restMs, REST_MS));
  }

  /** Asks this one again at once. */
  allow(service: string, key: string): void {
    this.times.delete(this.name(service, key));
  }

  forget(): void {
    this.times.clear();
  }

  /** The key itself is never kept. */
  private name(service: string, key: string): string {
    return `${service} ${createHash('sha256').update(key).digest('base64url').slice(0, 16)}`;
  }
}

/** Models that did not answer lately. The chat, the voice and the agent team share what they find out. */
export const busyModels = new Refusals();
