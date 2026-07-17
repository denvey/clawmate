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

export class JsonCollectionStore<T> {
  readonly filePath: string;
  private readonly legacyFilePath?: string;
  private writeQueue: Promise<void> = Promise.resolve();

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
    let resolveResult!: (value: R | PromiseLike<R>) => void;
    let rejectResult!: (reason?: unknown) => void;
    const resultPromise = new Promise<R>((resolve, reject) => {
      resolveResult = resolve;
      rejectResult = reject;
    });

    const run = async () => {
      try {
        const current = await this.readCollection();
        const next = await mutator([...current.items]);
        await this.writeCollection(next.items);
        resolveResult(next.result);
      } catch (error) {
        rejectResult(error);
      }
    };

    this.writeQueue = this.writeQueue.then(run, run);
    await this.writeQueue;
    return resultPromise;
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
