import { execFile } from "node:child_process";
import { chmod, mkdir, mkdtemp, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { fetchWithTimeout } from "../config/env.ts";
import { isSafePublicUrl } from "../security/auth.ts";

const run = promisify(execFile);
const BIN = path.resolve("data/bin/yt-dlp");
const RELEASE = "https://github.com/yt-dlp/yt-dlp/releases/latest/download/";
// Sites change often, so the downloader refreshes itself
const MAX_AGE_MS = 2 * 24 * 60 * 60 * 1000;

const HOSTS = [
  "youtube.com", "youtu.be", "tiktok.com", "instagram.com", "facebook.com", "fb.watch",
  "twitter.com", "x.com", "dailymotion.com", "dai.ly", "vimeo.com", "pinterest.com",
  "pin.it", "reddit.com", "snapchat.com", "likee.video",
];

let installing: Promise<void> | null = null;

async function ensureBinary(): Promise<void> {
  const info = await stat(BIN).catch(() => null);
  if (info && Date.now() - info.mtimeMs < MAX_AGE_MS) return;
  installing ??= (async () => {
    const asset = process.arch === "arm64" ? "yt-dlp_linux_aarch64" : "yt-dlp_linux";
    const res = await fetchWithTimeout(RELEASE + asset, { timeoutMs: 90000, redirect: "follow" });
    if (!res.ok) throw new Error(`yt-dlp download failed: HTTP ${res.status}`);
    await mkdir(path.dirname(BIN), { recursive: true });
    await writeFile(`${BIN}.tmp`, Buffer.from(await res.arrayBuffer()));
    await chmod(`${BIN}.tmp`, 0o755);
    await rename(`${BIN}.tmp`, BIN);
  })().finally(() => {
    installing = null;
  });
  // An older copy still works if the refresh fails
  await installing.catch((err) => {
    if (!info) throw err;
  });
}

export async function downloadVideo(
  url: string
): Promise<{ dataUrl: string; title: string } | null> {
  if (!isSafePublicUrl(url, HOSTS)) return null;
  const dir = await mkdtemp(path.join(os.tmpdir(), "ytdlp-"));
  try {
    await ensureBinary();
    const { stdout } = await run(
      BIN,
      [
        "--ignore-config", "--no-playlist", "--no-warnings", "--no-simulate",
        "--use-extractors", "default,-generic",
        "--js-runtimes", `node:${process.execPath}`,
        "--max-filesize", "64M",
        "-f", "bv*+ba/b",
        "-S", "vcodec:h264,res:480,acodec:m4a",
        "--merge-output-format", "mp4",
        "--print", "after_move:%(title)s",
        "-o", path.join(dir, "video.%(ext)s"),
        "--", url,
      ],
      { timeout: 120000, maxBuffer: 1024 * 1024 }
    );
    const file = (await readdir(dir)).find((f) => f.endsWith(".mp4"));
    if (!file) return null;
    const buf = await readFile(path.join(dir, file));
    return {
      dataUrl: `data:video/mp4;base64,${buf.toString("base64")}`,
      title: stdout.trim().split("\n")[0] || "Video",
    };
  } catch (err) {
    console.error("[yt-dlp]", err instanceof Error ? err.message.slice(-300) : err);
    return null;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// Accepts a link or a title; a title is searched on YouTube
export async function downloadTopVideo(query: string) {
  if (/^https?:\/\//i.test(query)) return downloadVideo(query);
  try {
    await ensureBinary();
    const { stdout } = await run(
      BIN,
      ["--ignore-config", "--flat-playlist", "--no-warnings", "--print", "url", "--", `ytsearch3:${query}`],
      { timeout: 30000 }
    );
    for (const url of stdout.split("\n").filter(Boolean).slice(0, 2)) {
      const video = await downloadVideo(url);
      if (video) return video;
    }
  } catch (err) {
    console.error("[yt-dlp search]", err instanceof Error ? err.message.slice(-300) : err);
  }
  return null;
}
