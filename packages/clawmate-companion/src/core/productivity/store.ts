import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ClawMateError } from "../errors";

interface StoredCollection<T> {
  schemaVersion: 1;
  updatedAt: string;
  items: T[];
}

export interface JsonCollectionStoreOptions {
  rootDir?: string;
  agentId?: string;
  workspaceId?: string;
  legacyAgentId?: string;
  fileName: string;
}

function resolveOpenClawHome(): string {
  return process.env.OPENCLAW_HOME?.trim() || path.join(os.homedir(), ".openclaw");
}

export function safeScopeName(value: string | undefined): string {
  const source = value?.trim() || "default";
  const normalized = source.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 64) || "default";
  if (normalized === source) {
    return normalized;
  }
  const suffix = crypto.createHash("sha256").update(source).digest("hex").slice(0, 8);
  return `${normalized.slice(0, 55)}-${suffix}`;
}

export function defaultProductivityDataRoot(): string {
  return path.join(resolveOpenClawHome(), "xinmo", "agents");
}

export function defaultExecutionDataRoot(): string {
  return path.join(resolveOpenClawHome(), "xinmo", "workspaces");
}

function isNodeError(error: unknown, code: string): boolean {
  return Boolean(error && typeof error === "object" && "code" in error && error.code === code);
}

// Codex MCP, Observer sync, and ordinary tools may construct separate stores
// for the same workspace file. Serialize by file path to prevent lost updates
// between those instances.
const FILE_WRITE_QUEUES = new Map<string, Promise<void>>();
const FILE_LOCK_STALE_MS = 120_000;
const FILE_LOCK_TIMEOUT_MS = 30_000;

async function acquireFileLock(filePath: string): Promise<() => Promise<void>> {
  const lockPath = `${filePath}.lock`;
  const startedAt = Date.now();
  let delayMs = 8;
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  for (;;) {
    try {
      const handle = await fs.open(lockPath, "wx", 0o600);
      await handle.writeFile(`${process.pid}:${Date.now()}\n`, "utf8");
      return async () => {
        await handle.close().catch(() => undefined);
        await fs.rm(lockPath, { force: true }).catch(() => undefined);
      };
    } catch (error) {
      if (!isNodeError(error, "EEXIST")) throw error;
      const stat = await fs.stat(lockPath).catch(() => undefined);
      if (stat && Date.now() - stat.mtimeMs > FILE_LOCK_STALE_MS) {
        await fs.rm(lockPath, { force: true }).catch(() => undefined);
        continue;
      }
      if (Date.now() - startedAt >= FILE_LOCK_TIMEOUT_MS) {
        throw new ClawMateError(`等待心魔数据文件锁超时: ${filePath}`, {
          code: "XINMO_STORE_LOCK_TIMEOUT",
        });
      }
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      delayMs = Math.min(delayMs * 2, 100);
    }
  }
}

export class JsonCollectionStore<T> {
  readonly filePath: string;
  private readonly legacyFilePath?: string;

  constructor(options: JsonCollectionStoreOptions) {
    const workspaceScoped = Boolean(options.workspaceId);
    const rootDir = options.rootDir ?? (workspaceScoped ? defaultExecutionDataRoot() : defaultProductivityDataRoot());
    const scopeDir = path.join(rootDir, safeScopeName(options.workspaceId ?? options.agentId));
    this.filePath = path.join(scopeDir, options.fileName);
    if (workspaceScoped && options.legacyAgentId && !options.rootDir) {
      this.legacyFilePath = path.join(defaultProductivityDataRoot(), safeScopeName(options.legacyAgentId), options.fileName);
    }
  }

  async list(): Promise<T[]> {
    const collection = await this.readCollection();
    return collection.items;
  }

  async transaction<R>(mutator: (items: T[]) => { items: T[]; result: R } | Promise<{ items: T[]; result: R }>): Promise<R> {
    const run = async (): Promise<R> => {
      let releaseLock: (() => Promise<void>) | undefined;
      try {
        releaseLock = await acquireFileLock(this.filePath);
        const current = await this.readCollection();
        const next = await mutator([...current.items]);
        await this.writeCollection(next.items);
        return next.result;
      } finally {
        await releaseLock?.();
      }
    };

    const queueKey = path.resolve(this.filePath);
    const previous = FILE_WRITE_QUEUES.get(queueKey) ?? Promise.resolve();
    const operation = previous.then(run, run);
    const next = operation.then(() => undefined, () => undefined);
    FILE_WRITE_QUEUES.set(queueKey, next);
    try {
      return await operation;
    } finally {
      if (FILE_WRITE_QUEUES.get(queueKey) === next) FILE_WRITE_QUEUES.delete(queueKey);
    }
  }

  private async readCollection(): Promise<StoredCollection<T>> {
    let raw: string;
    try {
      raw = await fs.readFile(this.filePath, "utf8");
    } catch (error) {
      if (isNodeError(error, "ENOENT")) {
        if (this.legacyFilePath) {
          try {
            raw = await fs.readFile(this.legacyFilePath, "utf8");
            await fs.mkdir(path.dirname(this.filePath), { recursive: true });
            await fs.copyFile(this.legacyFilePath, this.filePath);
          } catch (legacyError) {
            if (!isNodeError(legacyError, "ENOENT")) {
              throw new ClawMateError(`无法迁移心魔数据文件: ${this.legacyFilePath}`, {
                code: "XINMO_STORE_MIGRATION_FAILED",
                details: { cause: legacyError instanceof Error ? legacyError.message : String(legacyError) },
              });
            }
            return { schemaVersion: 1, updatedAt: new Date(0).toISOString(), items: [] };
          }
        } else {
          return { schemaVersion: 1, updatedAt: new Date(0).toISOString(), items: [] };
        }
      } else {
        throw new ClawMateError(`无法读取心魔数据文件: ${this.filePath}`, {
          code: "XINMO_STORE_READ_FAILED",
          details: { cause: error instanceof Error ? error.message : String(error) },
        });
      }
    }

    try {
      const parsed = JSON.parse(raw) as Partial<StoredCollection<T>>;
      if (parsed.schemaVersion !== 1 || !Array.isArray(parsed.items)) {
        throw new Error("unsupported collection shape");
      }
      return parsed as StoredCollection<T>;
    } catch (error) {
      throw new ClawMateError(`心魔数据文件格式无效: ${this.filePath}`, {
        code: "XINMO_STORE_PARSE_FAILED",
        details: { cause: error instanceof Error ? error.message : String(error) },
      });
    }
  }

  private async writeCollection(items: T[]): Promise<void> {
    await fs.mkdir(path.dirname(this.filePath), { recursive: true });
    const tempPath = `${this.filePath}.${process.pid}.${crypto.randomUUID()}.tmp`;
    const payload: StoredCollection<T> = {
      schemaVersion: 1,
      updatedAt: new Date().toISOString(),
      items,
    };

    try {
      await fs.writeFile(tempPath, `${JSON.stringify(payload, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
      await fs.rename(tempPath, this.filePath);
    } catch (error) {
      await fs.rm(tempPath, { force: true }).catch(() => undefined);
      throw new ClawMateError(`无法写入心魔数据文件: ${this.filePath}`, {
        code: "XINMO_STORE_WRITE_FAILED",
        details: { cause: error instanceof Error ? error.message : String(error) },
      });
    }
  }
}
