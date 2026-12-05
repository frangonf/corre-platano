import { describe, expect, it } from "vitest";

import { SeekableRangeSource, type SeekableReader } from "./tauri-range-source";

describe("seekable PMTiles range source", () => {
  it("reads exactly the requested range even when the reader returns short chunks", async () => {
    const contents = Uint8Array.from({ length: 32 }, (_, index) => index);
    let position = 0;
    let closed = false;
    const reader: SeekableReader = {
      seek: (offset) => {
        position = offset;
        return Promise.resolve();
      },
      read: (buffer) => {
        const count = Math.min(
          buffer.byteLength,
          2,
          contents.length - position,
        );
        if (count === 0) return Promise.resolve(null);
        buffer.set(contents.subarray(position, position + count));
        position += count;
        return Promise.resolve(count);
      },
      close: () => {
        closed = true;
        return Promise.resolve();
      },
    };
    const source = new SeekableRangeSource("local-pack", () =>
      Promise.resolve(reader),
    );

    const response = await source.getBytes(7, 6);

    expect([...new Uint8Array(response.data)]).toEqual([7, 8, 9, 10, 11, 12]);
    expect(closed).toBe(true);
  });

  it("does not open the archive for an already-cancelled request", async () => {
    let opened = false;
    const source = new SeekableRangeSource("local-pack", () => {
      opened = true;
      return Promise.reject(new Error("must not open"));
    });
    const controller = new AbortController();
    controller.abort();

    await expect(source.getBytes(0, 4, controller.signal)).rejects.toThrow(
      "aborted",
    );
    expect(opened).toBe(false);
  });

  it("rejects an incomplete range and still closes the file", async () => {
    let closed = false;
    const reader: SeekableReader = {
      seek: () => Promise.resolve(),
      read: () => Promise.resolve(null),
      close: () => {
        closed = true;
        return Promise.resolve();
      },
    };
    const source = new SeekableRangeSource("truncated-pack", () =>
      Promise.resolve(reader),
    );

    await expect(source.getBytes(0, 4)).rejects.toThrow("ended before");
    expect(closed).toBe(true);
  });
});
