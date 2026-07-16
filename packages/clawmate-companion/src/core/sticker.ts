import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { resolveStickerDir } from "./openclaw-paths";

export interface StickerSearchOptions {
  keyword: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  maxBytes?: number;
  now?: () => Date;
  pickIndex?: (candidateCount: number) => number;
}

export interface StickerSuccess {
  ok: true;
  keyword: string;
  imagePath: string;
  imageMarkdown: string;
  mediaLine: string;
  sourceUrl: string;
}

export interface StickerFailure {
  ok: false;
  keyword: string;
  error: string;
}

export type StickerResult = StickerSuccess | StickerFailure;

const DEFAULT_BASE_URL = "https://api.tangdouz.com";
const DEFAULT_TIMEOUT_MS = 5000;
const DEFAULT_MAX_BYTES = 3 * 1024 * 1024;
const MAX_CANDIDATES = 20;

const EXTENSION_BY_CONTENT_TYPE: Record<string, string> = {
  "image/gif": "gif",
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
};

async function fetchWithTimeout(
  fetchImpl: typeof fetch,
  url: string,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { signal: controller.signal, headers: { "User-Agent": "xinmo-companion" } });
  } finally {
    clearTimeout(timer);
  }
}

function extractCandidateUrls(payload: unknown): string[] {
  if (!Array.isArray(payload)) return [];
  const urls: string[] = [];
  for (const item of payload) {
    if (!item || typeof item !== "object") continue;
    const thumb = (item as { thumbSrc?: unknown }).thumbSrc;
    if (typeof thumb !== "string") continue;
    const normalized = thumb.startsWith("//") ? `https:${thumb}` : thumb;
    if (/^https?:\/\//i.test(normalized)) {
      urls.push(normalized);
      if (urls.length >= MAX_CANDIDATES) break;
    }
  }
  return urls;
}

function extensionFor(contentType: string | null, sourceUrl: string): string {
  const normalized = contentType?.split(";")[0]?.trim().toLowerCase() ?? "";
  if (EXTENSION_BY_CONTENT_TYPE[normalized]) return EXTENSION_BY_CONTENT_TYPE[normalized];
  const fromUrl = path.extname(new URL(sourceUrl).pathname).replace(".", "").toLowerCase();
  return ["gif", "png", "jpg", "jpeg", "webp"].includes(fromUrl) ? (fromUrl === "jpeg" ? "jpg" : fromUrl) : "gif";
}

export async function searchAndPersistSticker(options: StickerSearchOptions): Promise<StickerResult> {
  const keyword = options.keyword.trim();
  if (!keyword) {
    return { ok: false, keyword, error: "表情包关键词不能为空" };
  }
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
  const now = options.now ?? (() => new Date());

  try {
    const searchUrl = `${baseUrl}/a/biaoq.php?return=json&nr=${encodeURIComponent(keyword)}`;
    const response = await fetchWithTimeout(fetchImpl, searchUrl, timeoutMs);
    if (!response.ok) {
      return { ok: false, keyword, error: `表情包搜索失败: HTTP ${response.status}` };
    }
    // 第三方响应是不可信数据：只接受形如 http(s) 图片地址的 thumbSrc 字段。
    const candidates = extractCandidateUrls(await response.json().catch(() => null));
    if (candidates.length === 0) {
      return { ok: false, keyword, error: "没有找到匹配的表情包" };
    }

    const pick = options.pickIndex ?? ((count: number) => Math.floor(Math.random() * count));
    const sourceUrl = candidates[Math.min(Math.max(pick(candidates.length), 0), candidates.length - 1)];
    const imageResponse = await fetchWithTimeout(fetchImpl, sourceUrl, timeoutMs);
    if (!imageResponse.ok) {
      return { ok: false, keyword, error: `表情包下载失败: HTTP ${imageResponse.status}` };
    }
    const declaredLength = Number(imageResponse.headers.get("content-length"));
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      return { ok: false, keyword, error: "表情包图片超过大小限制" };
    }
    const buffer = Buffer.from(await imageResponse.arrayBuffer());
    if (buffer.byteLength === 0 || buffer.byteLength > maxBytes) {
      return { ok: false, keyword, error: "表情包图片为空或超过大小限制" };
    }

    const dir = resolveStickerDir(now());
    await fs.mkdir(dir, { recursive: true });
    const fileName = `sticker-${crypto.randomUUID()}.${extensionFor(imageResponse.headers.get("content-type"), sourceUrl)}`;
    const imagePath = path.join(dir, fileName);
    await fs.writeFile(imagePath, buffer, { mode: 0o600 });

    return {
      ok: true,
      keyword,
      imagePath,
      imageMarkdown: `![sticker](${imagePath})`,
      mediaLine: `MEDIA: ${imagePath}`,
      sourceUrl,
    };
  } catch (error) {
    return {
      ok: false,
      keyword,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}
