import { access, mkdir, readdir, rename, stat } from "node:fs/promises";
import { constants } from "node:fs";
import { basename, dirname, extname, join, relative, resolve } from "node:path";
import { spawn } from "node:child_process";

const SCRIPT_DIR = dirname(new URL(import.meta.url).pathname);
const DESKTOP_ROOT = resolve(SCRIPT_DIR, "..");
const PET_ROOT = join(DESKTOP_ROOT, "public", "pets", "yunji-campus-h3");
const VIDEO_ROOT = join(PET_ROOT, "video");
const OUTPUT_ROOT = join(PET_ROOT, "motion", "macos-alpha");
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
  ["pat-shy.mp4", [
    "format=rgba",
    "colorkey=0xF9F9F9:0.04:0.015",
    "scale=720:960:flags=lanczos",
    "format=rgba",
    "erosion=coordinates=255:threshold0=0:threshold1=0:threshold2=0:threshold3=65535",
    "erosion=coordinates=255:threshold0=0:threshold1=0:threshold2=0:threshold3=65535",
    "lutrgb=a='if(lt(val,160),0,255)'",
    "format=bgra",
  ].join(",")],
]);
const DEFAULT_GREEN_SCREEN_FILTER = [
  "chromakey=0x00ff00:0.18:0.015",
  "despill=green:mix=0.9:expand=0.35:red=0.2:green=-0.8:blue=0.2:brightness=0.06",
  "scale=720:960:flags=lanczos",
  "format=rgba",
  // Remove two spill-contaminated alpha pixels without eroding RGB detail.
  "erosion=coordinates=255:threshold0=0:threshold1=0:threshold2=0:threshold3=65535",
  "erosion=coordinates=255:threshold0=0:threshold1=0:threshold2=0:threshold3=65535",
  "lutrgb=a='if(lt(val,160),0,255)'",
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

async function convert(ffmpeg, input, index, total) {
  const output = outputPathFor(input);
  await mkdir(dirname(output), { recursive: true });
  if (!FORCE) {
    try {
      const [inputStat, outputStat] = await Promise.all([stat(input), stat(output)]);
      if (outputStat.size > 0 && outputStat.mtimeMs >= inputStat.mtimeMs) {
        console.log(`[${index}/${total}] skip ${relative(VIDEO_ROOT, input)}`);
        return;
      }
    } catch {
      // Missing output is converted below.
    }
  }

  const temporary = `${output}.tmp-${process.pid}`;
  const relativeInput = relative(VIDEO_ROOT, input);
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
  console.log(`Built ${files.length} macOS HEVC Alpha assets in ${relative(DESKTOP_ROOT, OUTPUT_ROOT)}`);
}

await main();
