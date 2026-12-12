import { m } from "@/paraglide/messages.js";
import type { RangeResponse, Source } from "pmtiles";

export type SeekableReader = {
  seek: (offset: number) => Promise<unknown>;
  read: (buffer: Uint8Array) => Promise<number | null>;
  close: () => Promise<unknown>;
};

type OpenReader = () => Promise<SeekableReader>;

export class SeekableRangeSource implements Source {
  constructor(
    private readonly key: string,
    private readonly openReader: OpenReader,
  ) {}

  getKey(): string {
    return this.key;
  }

  async getBytes(
    offset: number,
    length: number,
    signal?: AbortSignal,
  ): Promise<RangeResponse> {
    signal?.throwIfAborted();
    const reader = await this.openReader();

    try {
      await reader.seek(offset);
      const bytes = new Uint8Array(length);
      let cursor = 0;

      while (cursor < length) {
        signal?.throwIfAborted();
        const count = await reader.read(bytes.subarray(cursor));
        if (count === null || count === 0) {
          throw new Error(
            m.map_range_error({ start: offset, end: offset + length - 1 }),
          );
        }
        cursor += count;
      }

      return { data: bytes.buffer };
    } finally {
      await reader.close();
    }
  }
}
