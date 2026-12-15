import { describe, expect, it } from 'vitest';
import { parseSseStream, safeJsonParse } from '../../server/src/providers/sseParser.js';

function streamFromChunks(chunks: Uint8Array[]): ReadableStream<Uint8Array> {
  let index = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (index < chunks.length) {
        controller.enqueue(chunks[index]!);
        index++;
      } else {
        controller.close();
      }
    },
  });
}

describe('parseSseStream', () => {
  it('handles 1-byte chunk splitting fuzzing across CRLF, comments, multi-line data, and [DONE]', async () => {
    const raw =
      ': keep-alive ping\r\n' +
      'event: delta\r\n' +
      'data: {"text":"hello"}\r\n\r\n' +
      'data: line1\n' +
      'data: line2\n\n' +
      ': another comment\n' +
      'data: [DONE]\n\n';

    const bytes = new TextEncoder().encode(raw);

    // Fuzz every fixed chunk size from 1 to 9 bytes
    for (const chunkSize of [1, 2, 3, 5, 7, 9]) {
      const chunks: Uint8Array[] = [];
      for (let i = 0; i < bytes.length; i += chunkSize) {
        chunks.push(bytes.slice(i, i + chunkSize));
      }

      const frames = [];
      for await (const frame of parseSseStream(streamFromChunks(chunks))) {
        frames.push(frame);
      }

      expect(frames).toEqual([
        { event: 'delta', data: '{"text":"hello"}' },
        { event: 'message', data: 'line1\nline2' },
        { event: 'message', data: '[DONE]' },
      ]);
    }
  });

  it('decodes multi-byte UTF-8 emojis and Arabic RTL text split mid-codepoint', async () => {
    const text = 'data: {"msg":"مرحباً 🚀🎉👨‍👩‍👧‍👦"}\n\n';
    const bytes = new TextEncoder().encode(text);
    // Split 1 byte at a time so every multi-byte UTF-8 character is broken across chunks
    const chunks = Array.from(bytes, (b) => new Uint8Array([b]));

    const frames = [];
    for await (const frame of parseSseStream(streamFromChunks(chunks))) {
      frames.push(frame);
    }

    expect(frames).toHaveLength(1);
    expect(frames[0]!.data).toBe('{"msg":"مرحباً 🚀🎉👨‍👩‍👧‍👦"}');
    expect(frames[0]!.data).not.toContain('\uFFFD');
  });

  it('flushes trailing frame when stream ends without trailing blank line', async () => {
    const raw = 'event: message_stop\ndata: {"type":"message_stop"}';
    const bytes = new TextEncoder().encode(raw);
    const frames = [];
    for await (const frame of parseSseStream(streamFromChunks([bytes]))) {
      frames.push(frame);
    }
    expect(frames).toEqual([{ event: 'message_stop', data: '{"type":"message_stop"}' }]);
  });

  it('handles malformed JSON safely via safeJsonParse without crashing', () => {
    const bad = safeJsonParse('{"choices":[{"delta":');
    expect(bad.ok).toBe(false);
    const good = safeJsonParse<{ a: number }>('{"a":42}');
    expect(good.ok).toBe(true);
    if (good.ok) {
      expect(good.value.a).toBe(42);
    }
  });
});
