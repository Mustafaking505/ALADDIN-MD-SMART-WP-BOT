import fs from "node:fs";
import path from "node:path";
import JSZip from "jszip";

const ROOT_FILES_WHITELIST = [
  ".env.example",
  ".gitignore",
  ".node-version",
  "README.md",
  "favicon.ico",
  "index.html",
  "metadata.json",
  "package.json",
  "railway.json",
  "railpack.json",
  "server.ts",
  "tsconfig.json",
  "vite.config.ts",
];

const ROOT_DIRS_WHITELIST = ["server", "src", "public"];

const IGNORED_NAMES = new Set([
  "node_modules",
  "dist",
  ".git",
  ".aistudio",
  "data",
  ".env",
  ".env.local",
  ".env.production",
  ".env.development",
  ".DS_Store",
  "bun.lock",
]);

function isExcludedEntry(name: string): boolean {
  if (IGNORED_NAMES.has(name)) return true;
  if (name.startsWith(".env") && name !== ".env.example") return true;
  const lower = name.toLowerCase();
  if (
    lower.endsWith(".db") ||
    lower.endsWith(".db-wal") ||
    lower.endsWith(".db-shm") ||
    lower.endsWith(".sqlite") ||
    lower.endsWith(".log") ||
    lower.endsWith(".zip")
  ) {
    return true;
  }
  return false;
}

async function addDirectoryRecursive(
  zipFolder: JSZip,
  absDir: string,
  stats: { count: number }
): Promise<void> {
  const entries = await fs.promises.readdir(absDir, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (isExcludedEntry(entry.name)) continue;
    const fullPath = path.join(absDir, entry.name);
    if (entry.isDirectory()) {
      const subFolder = zipFolder.folder(entry.name);
      if (subFolder) {
        await addDirectoryRecursive(subFolder, fullPath, stats);
      }
    } else if (entry.isFile()) {
      const buf = await fs.promises.readFile(fullPath);
      zipFolder.file(entry.name, buf);
      stats.count += 1;
    }
  }
}

export async function buildAladdinBotZipBuffer(): Promise<{
  buffer: Buffer;
  fileCount: number;
  fileName: string;
}> {
  const rootDir = process.cwd();
  const zip = new JSZip();
  const rootFolder = zip.folder("aladdin-md79-bot")!;
  const stats = { count: 0 };

  for (const fileName of ROOT_FILES_WHITELIST) {
    const absPath = path.join(rootDir, fileName);
    try {
      const st = await fs.promises.stat(absPath);
      if (st.isFile()) {
        const buf = await fs.promises.readFile(absPath);
        rootFolder.file(fileName, buf);
        stats.count += 1;
      }
    } catch {
      // Optional root file missing; skip safely
    }
  }

  for (const dirName of ROOT_DIRS_WHITELIST) {
    const absDir = path.join(rootDir, dirName);
    try {
      const st = await fs.promises.stat(absDir);
      if (st.isDirectory()) {
        const subFolder = rootFolder.folder(dirName);
        if (subFolder) {
          await addDirectoryRecursive(subFolder, absDir, stats);
        }
      }
    } catch {
      // Directory missing; skip safely
    }
  }

  const buffer = await zip.generateAsync({
    type: "nodebuffer",
    compression: "DEFLATE",
    compressionOptions: { level: 6 },
  });

  return {
    buffer,
    fileCount: stats.count,
    fileName: "aladdin-md79-bot.zip",
  };
}
