export interface SseFrame {
  event: string;
  data: string;
  id?: string;
}

/**
 * Incrementally parses an SSE byte stream into discrete frames.
 * Handles arbitrary chunk splits, CRLF/LF/CR endings, multi-line data fields,
 * keep-alive comment lines (starting with ':'), and split multi-byte UTF-8 characters.
 */
export async function* parseSseStream(
  stream: ReadableStream<Uint8Array>,
  signal?: AbortSignal,
): AsyncGenerator<SseFrame, void, undefined> {
  const reader = stream.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: false });

  let buffer = '';
  let currentEvent = 'message';
  let dataLines: string[] = [];
  let currentId: string | undefined;

  const flushFrame = (): SseFrame | null => {
    if (dataLines.length === 0) {
      currentEvent = 'message';
      currentId = undefined;
      return null;
    }
    const frame: SseFrame = {
      event: currentEvent,
      data: dataLines.join('\n'),
      ...(currentId !== undefined ? { id: currentId } : {}),
    };
    currentEvent = 'message';
    dataLines = [];
    currentId = undefined;
    return frame;
  };

  const processLine = (rawLine: string): SseFrame | null => {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;

    if (line === '') {
      return flushFrame();
    }

    // Comment / keep-alive line
    if (line.startsWith(':')) {
      return null;
    }

    const colonIndex = line.indexOf(':');
    const field = colonIndex === -1 ? line : line.slice(0, colonIndex);
    let value = colonIndex === -1 ? '' : line.slice(colonIndex + 1);
    if (value.startsWith(' ')) {
      value = value.slice(1);
    }

    switch (field) {
      case 'event':
        currentEvent = value || 'message';
        break;
      case 'data':
        dataLines.push(value);
        break;
      case 'id':
        if (!value.includes('\0')) {
          currentId = value;
        }
        break;
      default:
        // Ignore unknown SSE fields (e.g. retry)
        break;
    }
    return null;
  };

  const consumeLines = (flushRemainder: boolean): SseFrame[] => {
    const frames: SseFrame[] = [];
    // Normalize standalone \r not followed by \n when flushing or when another char follows
    let searchFrom = 0;
    while (searchFrom < buffer.length) {
      const lfIdx = buffer.indexOf('\n', searchFrom);
      const crIdx = buffer.indexOf('\r', searchFrom);

      if (lfIdx === -1 && crIdx === -1) {
        break;
      }

      if (crIdx !== -1 && (lfIdx === -1 || crIdx < lfIdx)) {
        // If '\r' is the very last char in buffer and we aren't flushing, wait for next chunk
        // in case it is followed by '\n'
        if (crIdx === buffer.length - 1 && !flushRemainder) {
          break;
        }
        const isCrLf = buffer[crIdx + 1] === '\n';
        const line = buffer.slice(searchFrom, crIdx);
        searchFrom = isCrLf ? crIdx + 2 : crIdx + 1;
        const frame = processLine(line);
        if (frame) frames.push(frame);
      } else if (lfIdx !== -1) {
        const line = buffer.slice(searchFrom, lfIdx);
        searchFrom = lfIdx + 1;
        const frame = processLine(line);
        if (frame) frames.push(frame);
      }
    }

    buffer = buffer.slice(searchFrom);
    if (flushRemainder && buffer.length > 0) {
      const tailLine = buffer;
      buffer = '';
      const frame = processLine(tailLine);
      if (frame) frames.push(frame);
    }
    return frames;
  };

  try {
    while (true) {
      if (signal?.aborted) {
        break;
      }
      const { value, done } = await reader.read();
      if (done) {
        buffer += decoder.decode();
        for (const frame of consumeLines(true)) {
          yield frame;
        }
        const trailing = flushFrame();
        if (trailing) {
          yield trailing;
        }
        break;
      }

      if (value) {
        buffer += decoder.decode(value, { stream: true });
        for (const frame of consumeLines(false)) {
          yield frame;
        }
      }
    }
  } finally {
    try {
      await reader.cancel();
    } catch {
      // Ignore cancellation errors on already-closed streams.
    }
  }
}

export function safeJsonParse<T = unknown>(
  raw: string,
): { ok: true; value: T } | { ok: false; error: Error } {
  try {
    return { ok: true, value: JSON.parse(raw) as T };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err : new Error('Invalid JSON'),
    };
  }
}
