import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { searchAndPersistSticker } from "./sticker";

async function withTempOpenClawHome<T>(run: () => Promise<T>): Promise<T> {
  const previous = process.env.OPENCLAW_HOME;
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "xinmo-sticker-home-"));
  process.env.OPENCLAW_HOME = home;
  try {
    return await run();
  } finally {
    if (previous === undefined) delete process.env.OPENCLAW_HOME;
    else process.env.OPENCLAW_HOME = previous;
  }
}

const GIF_BYTES = Buffer.from("GIF89a-stub-image-bytes");

function stickerFetch(searchPayload: unknown): typeof fetch {
  return (async (url: RequestInfo | URL) => {
    const target = String(url);
    if (target.includes("biaoq.php")) {
      return new Response(JSON.stringify(searchPayload), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    return new Response(GIF_BYTES, {
      status: 200,
      headers: { "content-type": "image/gif", "content-length": String(GIF_BYTES.byteLength) },
    });
  }) as unknown as typeof fetch;
}

test("sticker search downloads one candidate to local storage", async () => {
  await withTempOpenClawHome(async () => {
    const result = await searchAndPersistSticker({
      keyword: "加油",
      fetchImpl: stickerFetch([
        { thumbSrc: "https://img.example.com/a.gif" },
        { thumbSrc: "//img.example.com/b.gif" },
        { thumbSrc: "javascript:alert(1)" },
      ]),
      pickIndex: () => 1,
      now: () => new Date("2026-07-14T10:00:00.000Z"),
    });

    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.sourceUrl, "https://img.example.com/b.gif");
      assert.match(result.imagePath, /clawmate-stickers/);
      assert.match(result.mediaLine, /^MEDIA: /);
      const stored = await fs.readFile(result.imagePath);
      assert.equal(stored.byteLength, GIF_BYTES.byteLength);
    }
  });
});

test("sticker search degrades on empty results, oversize images, and provider failures", async () => {
  await withTempOpenClawHome(async () => {
    const empty = await searchAndPersistSticker({ keyword: "加油", fetchImpl: stickerFetch([]) });
    assert.equal(empty.ok, false);

    const oversize = await searchAndPersistSticker({
      keyword: "加油",
      fetchImpl: stickerFetch([{ thumbSrc: "https://img.example.com/a.gif" }]),
      maxBytes: 4,
      pickIndex: () => 0,
    });
    assert.equal(oversize.ok, false);

    const failing = await searchAndPersistSticker({
      keyword: "加油",
      fetchImpl: (async () => {
        throw new Error("network down");
      }) as unknown as typeof fetch,
    });
    assert.equal(failing.ok, false);

    const blank = await searchAndPersistSticker({ keyword: "  ", fetchImpl: stickerFetch([]) });
    assert.equal(blank.ok, false);
  });
});
