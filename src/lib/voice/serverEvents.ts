/** Reads the events of a streamed answer, one after the other. */
export interface ServerEvent {
  type: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- each event has its own form
  data: any;
}

function readEvent(block: string): ServerEvent | null {
  let type = 'message';
  let data: unknown;
  for (const line of block.split('\n')) {
    if (line.startsWith('event: ')) type = line.slice(7).trim();
    if (!line.startsWith('data: ')) continue;
    try { data = JSON.parse(line.slice(6)); } catch { /* Cut off in the middle. */ }
  }
  return data === undefined ? null : { type, data };
}

/** `onSign` is called for everything that arrives, also for the comments that only say "still at work". */
export async function* serverEvents(body: ReadableStream<Uint8Array>, onSign: () => void = () => {}): AsyncGenerator<ServerEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      onSign();
      buffer += decoder.decode(value, { stream: true });
      const blocks = buffer.split('\n\n');
      buffer = blocks.pop() ?? '';
      for (const block of blocks) {
        const event = readEvent(block);
        if (event) yield event;
      }
    }
    const last = readEvent(buffer);
    if (last) yield last;
  } finally {
    // Whoever stops reading no longer needs the rest.
    void reader.cancel().catch(() => {});
  }
}
