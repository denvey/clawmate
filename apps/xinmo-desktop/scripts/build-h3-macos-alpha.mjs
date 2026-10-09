import { access, mkdir, readdir, rename, stat, writeFile } from "node:fs/promises";
import { constants } from "node:fs";
import { basename, dirname, extname, join, relative, resolve } from "node:path";
import { spawn } from "node:child_process";

const SCRIPT_DIR = dirname(new URL(import.meta.url).pathname);
const DESKTOP_ROOT = resolve(SCRIPT_DIR, "..");
const PET_ROOT = join(DESKTOP_ROOT, "public", "pets", "yunji-campus-h3");
const VIDEO_ROOT = join(PET_ROOT, "video");
const OUTPUT_ROOT = join(PET_ROOT, "motion", "macos-alpha");
const HIT_MASK_ROOT = join(PET_ROOT, "motion", "macos-alpha-hit");
const HIT_MASK_WIDTH = 48;
const HIT_MASK_HEIGHT = 64;
const HIT_MASK_FPS = 24;
const HIT_MASK_HEADER_BYTES = 20;
const HIT_MASK_VIDEOS = new Set(["idle.mp4"]);
const HIT_MASK_NEIGHBORS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const DEFAULT_FFMPEG_CANDIDATES = [
  process.env.FFMPEG_BIN,
  "/opt/homebrew/bin/ffmpeg",
  "/usr/local/bin/ffmpeg",
  "/Users/denvey/Library/Application Support/com.snapany.desktop/tools/ffmpeg/8.0/ffmpeg",
].filter(Boolean);
const CONCURRENCY = Math.max(1, Math.min(8, Number(process.env.H3_ALPHA_JOBS) || 3));
const FORCE = process.argv.includes("--force");
const UNUSED_LEGACY_VIDEOS = new Set(["flirt-close.mp4", "success.mp4"]);
const FILTERS_BY_VIDEO = new Map([
  // Normalized idle green screen: suppress green spill without shifting blue clothing.
  ["idle.mp4", "chromakey=0x00ff00:0.16:0.05,format=rgba,despill=green:mix=0:expand=0:green=-1,scale=720:960:flags=lanczos,format=bgra"],
  ["pat-shy.mp4", [
    "format=rgba",
    "colorkey=0xF9F9F9:0.04:0.03",
    "scale=720:960:flags=lanczos",
    "format=rgba",
    "erosion=coordinates=255:threshold0=0:threshold1=0:threshold2=0:threshold3=65535",
    "lutrgb=a='if(lt(val,32),0,if(gt(val,232),255,val))'",
    "format=bgra",
  ].join(",")],
]);
const DEFAULT_GREEN_SCREEN_FILTER = [
  "chromakey=0x00ff00:0.16:0.03",
  "despill=green:mix=0.9:expand=0.35:red=0.2:green=-0.8:blue=0.2:brightness=0.06",
  "scale=720:960:flags=lanczos",
  "format=rgba",
  // Remove one spill-contaminated alpha pixel, then preserve a soft edge
  // instead of shrinking the subject with a second erosion and binary cutoff.
  "erosion=coordinates=255:threshold0=0:threshold1=0:threshold2=0:threshold3=65535",
  "lutrgb=a='if(lt(val,32),0,if(gt(val,232),255,val))'",
  "format=bgra",
].join(",");

async function isExecutable(path) {
  try {
    await access(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

async function resolveFfmpeg() {
  for (const candidate of DEFAULT_FFMPEG_CANDIDATES) {
    if (await isExecutable(candidate)) return candidate;
  }
  throw new Error("ffmpeg not found; set FFMPEG_BIN to an ffmpeg build with hevc_videotoolbox alpha support");
}

async function collectMp4Files(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(entries.map(async (entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return collectMp4Files(path);
    return entry.isFile() && extname(entry.name).toLowerCase() === ".mp4" ? [path] : [];
  }));
  return nested.flat().sort();
}

function outputPathFor(input) {
  const relativePath = relative(VIDEO_ROOT, input);
  return join(OUTPUT_ROOT, relativePath.slice(0, -extname(relativePath).length) + ".mov");
}

function hitMaskPathFor(input) {
  const relativePath = relative(VIDEO_ROOT, input);
  return join(HIT_MASK_ROOT, relativePath.slice(0, -extname(relativePath).length) + ".mask");
}

function run(command, args) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk) => {
      stderr = (stderr + chunk).slice(-12_000);
    });
    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) resolvePromise();
      else reject(new Error(`${basename(command)} exited ${code}\n${stderr}`));
    });
  });
}

function capture(command, args) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });
    const stdout = [];
    let stderr = "";
    child.stdout.on("data", (chunk) => stdout.push(chunk));
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk) => {
      stderr = (stderr + chunk).slice(-12_000);
    });
    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) resolvePromise(Buffer.concat(stdout));
      else reject(new Error(`${basename(command)} exited ${code}\n${stderr}`));
    });
  });
}

async function buildHitMask(ffmpeg, output, hitMask) {
  const raw = await capture(ffmpeg, [
    "-hide_banner",
    "-loglevel", "error",
    "-i", output,
    "-vf", [
      "alphaextract",
      `scale=${HIT_MASK_WIDTH}:${HIT_MASK_HEIGHT}:flags=area`,
      "lut=y='if(gte(val,24),255,0)'",
      "format=gray",
    ].join(","),
    "-an",
    "-f", "rawvideo",
    "-pix_fmt", "gray",
    "pipe:1",
  ]);
  const pixelsPerFrame = HIT_MASK_WIDTH * HIT_MASK_HEIGHT;
  if (raw.length === 0 || raw.length % pixelsPerFrame !== 0) {
    throw new Error(`invalid hit mask frame data for ${relative(DESKTOP_ROOT, output)}`);
  }
  const frameCount = raw.length / pixelsPerFrame;
  const bytesPerFrame = Math.ceil(pixelsPerFrame / 8);
  const packed = Buffer.alloc(HIT_MASK_HEADER_BYTES + frameCount * bytesPerFrame);
  packed.write("H3MASK1", 0, "ascii");
  packed.writeUInt8(1, 7);
  packed.writeUInt16LE(HIT_MASK_WIDTH, 8);
  packed.writeUInt16LE(HIT_MASK_HEIGHT, 10);
  packed.writeUInt16LE(HIT_MASK_FPS * 100, 12);
  packed.writeUInt16LE(0, 14);
  packed.writeUInt32LE(frameCount, 16);
  for (let frame = 0; frame < frameCount; frame += 1) {
    const sourceOffset = frame * pixelsPerFrame;
    const targetOffset = HIT_MASK_HEADER_BYTES + frame * bytesPerFrame;
    const visited = new Uint8Array(pixelsPerFrame);
    let largestComponent = [];
    for (let pixel = 0; pixel < pixelsPerFrame; pixel += 1) {
      if (raw[sourceOffset + pixel] === 0 || visited[pixel]) continue;
      const queue = [pixel];
      const component = [];
      visited[pixel] = 1;
      for (let cursor = 0; cursor < queue.length; cursor += 1) {
        const current = queue[cursor];
        component.push(current);
        const x = current % HIT_MASK_WIDTH;
        const y = Math.floor(current / HIT_MASK_WIDTH);
        for (const [deltaX, deltaY] of HIT_MASK_NEIGHBORS) {
          const nextX = x + deltaX;
          const nextY = y + deltaY;
          if (
            nextX < 0
            || nextX >= HIT_MASK_WIDTH
            || nextY < 0
            || nextY >= HIT_MASK_HEIGHT
          ) continue;
          const next = nextY * HIT_MASK_WIDTH + nextX;
          if (visited[next] || raw[sourceOffset + next] === 0) continue;
          visited[next] = 1;
          queue.push(next);
        }
      }
      if (component.length > largestComponent.length) largestComponent = component;
    }
    for (const pixel of largestComponent) {
      packed[targetOffset + (pixel >> 3)] |= 1 << (pixel & 7);
    }
  }
  await mkdir(dirname(hitMask), { recursive: true });
  const temporary = `${hitMask}.tmp-${process.pid}`;
  await writeFile(temporary, packed);
  await rename(temporary, hitMask);
}

async function convert(ffmpeg, input, index, total) {
  const output = outputPathFor(input);
  const hitMask = hitMaskPathFor(input);
  const relativeInput = relative(VIDEO_ROOT, input);
  const buildsHitMask = HIT_MASK_VIDEOS.has(relativeInput);
  await mkdir(dirname(output), { recursive: true });
  if (!FORCE) {
    try {
      const [inputStat, outputStat] = await Promise.all([stat(input), stat(output)]);
      if (outputStat.size > 0 && outputStat.mtimeMs >= inputStat.mtimeMs) {
        if (!buildsHitMask) {
          console.log(`[${index}/${total}] skip ${relativeInput}`);
          return;
        }
        try {
          const hitMaskStat = await stat(hitMask);
          if (
            hitMaskStat.size > HIT_MASK_HEADER_BYTES
            && hitMaskStat.mtimeMs >= outputStat.mtimeMs
          ) {
            console.log(`[${index}/${total}] skip ${relativeInput}`);
            return;
          }
        } catch {
          // Missing mask is generated from the current HEVC Alpha movie below.
        }
        console.log(`[${index}/${total}] mask ${relativeInput}`);
        await buildHitMask(ffmpeg, output, hitMask);
        return;
      }
    } catch {
      // Missing output is converted below.
    }
  }

  const temporary = `${output}.tmp-${process.pid}`;
  const videoFilter = FILTERS_BY_VIDEO.get(relativeInput) ?? DEFAULT_GREEN_SCREEN_FILTER;
  console.log(`[${index}/${total}] build ${relative(VIDEO_ROOT, input)}`);
  await run(ffmpeg, [
    "-y",
    "-hide_banner",
    "-loglevel", "error",
    "-i", input,
    "-vf", videoFilter,
    "-an",
    "-c:v", "hevc_videotoolbox",
    "-tag:v", "hvc1",
    "-alpha_quality", "1",
    "-q:v", "65",
    "-movflags", "+faststart",
    "-f", "mov",
    temporary,
  ]);
  await rename(temporary, output);
  if (buildsHitMask) await buildHitMask(ffmpeg, output, hitMask);
}

async function main() {
  const ffmpeg = await resolveFfmpeg();
  const files = (await collectMp4Files(VIDEO_ROOT)).filter(
    (file) => !UNUSED_LEGACY_VIDEOS.has(relative(VIDEO_ROOT, file)),
  );
  let nextIndex = 0;
  const workers = Array.from({ length: Math.min(CONCURRENCY, files.length) }, async () => {
    while (nextIndex < files.length) {
      const index = nextIndex;
      nextIndex += 1;
      await convert(ffmpeg, files[index], index + 1, files.length);
    }
  });
  await Promise.all(workers);
  console.log(
    `Built ${files.length} macOS HEVC Alpha assets and idle hit mask in ${relative(DESKTOP_ROOT, OUTPUT_ROOT)}`,
  );
}

await main();
