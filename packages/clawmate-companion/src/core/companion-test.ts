import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { ClawMateError } from "./errors";
import { defaultProductivityDataRoot, safeScopeName } from "./productivity/store";

interface CompanionTestAuthorizationEntry {
  tokenHash: string;
  sessionKey: string;
  expiresAt: number;
  stage: "armed" | "gate_consumed" | "message_recorded";
}

const DEFAULT_TOKEN_TTL_MS = 2 * 60_000;
const LOCK_STALE_MS = 30_000;
const LOCK_TIMEOUT_MS = 5_000;

function normalizedAgentId(agentId?: string): string {
  return agentId?.trim() || "main";
}

/**
 * Keeps the test-only gate private to the exact Agent turn started by the
 * desktop test RPC. OpenClaw loads Gateway handlers and Agent tools in
 * isolated plugin runtimes, so the short-lived authorization is stored in a
 * shared 0600 file and mutated under an inter-process lock.
 */
export class CompanionTestAuthorization {
  private readonly now: () => number;
  private readonly ttlMs: number;
  private readonly rootDir: string;

  constructor(options: { now?: () => number; ttlMs?: number; rootDir?: string } = {}) {
    this.now = options.now ?? Date.now;
    this.ttlMs = Math.max(1_000, options.ttlMs ?? DEFAULT_TOKEN_TTL_MS);
    this.rootDir = options.rootDir ?? defaultProductivityDataRoot();
  }

  async arm(agentId: string | undefined, sessionKey: string): Promise<string> {
    const key = normalizedAgentId(agentId);
    return this.withLock(key, async () => {
      const current = await this.readEntry(key);
      if (current && current.expiresAt > this.now()) {
        throw new ClawMateError("该角色已有随机问候测试正在运行，请稍候", {
          code: "XINMO_COMPANION_TEST_IN_PROGRESS",
          transient: true,
        });
      }
      const token = crypto.randomUUID();
      await this.writeEntry(key, {
        tokenHash: this.tokenHash(token),
        sessionKey,
        expiresAt: this.now() + this.ttlMs,
        stage: "armed",
      });
      return token;
    });
  }

  async consume(agentId: string | undefined, sessionKey: string | undefined, token: unknown): Promise<boolean> {
    if (typeof token !== "string" || !token) return false;
    const key = normalizedAgentId(agentId);
    return this.withLock(key, async () => {
      const current = await this.activeEntry(key);
      if (!current || current.stage !== "armed" || sessionKey !== current.sessionKey) return false;
      if (!this.hashesEqual(current.tokenHash, this.tokenHash(token))) return false;
      await this.writeEntry(key, { ...current, stage: "gate_consumed" });
      return true;
    });
  }

  async isTestSession(agentId: string | undefined, sessionKey: string | undefined): Promise<boolean> {
    const key = normalizedAgentId(agentId);
    return this.withLock(key, async () => {
      const current = await this.activeEntry(key);
      return Boolean(current && sessionKey === current.sessionKey);
    });
  }

  async consumeMessagePermit(agentId: string | undefined, sessionKey: string | undefined): Promise<boolean> {
    const key = normalizedAgentId(agentId);
    return this.withLock(key, async () => {
      const current = await this.activeEntry(key);
      if (!current || sessionKey !== current.sessionKey || current.stage !== "gate_consumed") return false;
      await this.writeEntry(key, { ...current, stage: "message_recorded" });
      return true;
    });
  }

  async revoke(agentId: string | undefined, token: string): Promise<void> {
    const key = normalizedAgentId(agentId);
    await this.withLock(key, async () => {
      const current = await this.readEntry(key);
      if (current && this.hashesEqual(current.tokenHash, this.tokenHash(token))) {
        await fs.rm(this.entryPath(key), { force: true });
      }
    });
  }

  private agentDir(key: string): string {
    return path.join(this.rootDir, safeScopeName(key));
  }

  private entryPath(key: string): string {
    return path.join(this.agentDir(key), "companion-test-authorization.json");
  }

  private async activeEntry(key: string): Promise<CompanionTestAuthorizationEntry | undefined> {
    const current = await this.readEntry(key);
    if (current && current.expiresAt <= this.now()) {
      await fs.rm(this.entryPath(key), { force: true });
      return undefined;
    }
    return current;
  }

  private async readEntry(key: string): Promise<CompanionTestAuthorizationEntry | undefined> {
    try {
      const parsed = JSON.parse(await fs.readFile(this.entryPath(key), "utf8")) as Partial<CompanionTestAuthorizationEntry>;
      if (
        typeof parsed.tokenHash !== "string"
        || typeof parsed.sessionKey !== "string"
        || typeof parsed.expiresAt !== "number"
        || !["armed", "gate_consumed", "message_recorded"].includes(parsed.stage ?? "")
      ) {
        await fs.rm(this.entryPath(key), { force: true });
        return undefined;
      }
      return parsed as CompanionTestAuthorizationEntry;
    } catch (error) {
      if (this.isNodeError(error, "ENOENT")) return undefined;
      throw error;
    }
  }

  private async writeEntry(key: string, entry: CompanionTestAuthorizationEntry): Promise<void> {
    const filePath = this.entryPath(key);
    await fs.mkdir(path.dirname(filePath), { recursive: true, mode: 0o700 });
    const temporaryPath = `${filePath}.${process.pid}.${crypto.randomUUID()}.tmp`;
    try {
      await fs.writeFile(temporaryPath, `${JSON.stringify(entry)}\n`, { encoding: "utf8", mode: 0o600 });
      await fs.rename(temporaryPath, filePath);
    } catch (error) {
      await fs.rm(temporaryPath, { force: true }).catch(() => undefined);
      throw error;
    }
  }

  private async withLock<T>(key: string, operation: () => Promise<T>): Promise<T> {
    const directory = this.agentDir(key);
    const lockPath = path.join(directory, ".companion-test-authorization.lock");
    await fs.mkdir(directory, { recursive: true, mode: 0o700 });
    const startedAt = Date.now();
    while (true) {
      try {
        await fs.mkdir(lockPath, { mode: 0o700 });
        break;
      } catch (error) {
        if (!this.isNodeError(error, "EEXIST")) throw error;
        const stat = await fs.stat(lockPath).catch(() => undefined);
        if (stat && Date.now() - stat.mtimeMs > LOCK_STALE_MS) {
          await fs.rm(lockPath, { recursive: true, force: true });
          continue;
        }
        if (Date.now() - startedAt >= LOCK_TIMEOUT_MS) {
          throw new ClawMateError("随机问候测试授权正忙，请稍后重试", {
            code: "XINMO_COMPANION_TEST_IN_PROGRESS",
            transient: true,
          });
        }
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    }
    try {
      return await operation();
    } finally {
      await fs.rm(lockPath, { recursive: true, force: true });
    }
  }

  private tokenHash(token: string): string {
    return crypto.createHash("sha256").update(token).digest("hex");
  }

  private hashesEqual(left: string, right: string): boolean {
    const leftBuffer = Buffer.from(left);
    const rightBuffer = Buffer.from(right);
    return leftBuffer.length === rightBuffer.length && crypto.timingSafeEqual(leftBuffer, rightBuffer);
  }

  private isNodeError(error: unknown, code: string): boolean {
    return Boolean(error && typeof error === "object" && "code" in error && error.code === code);
  }
}

export function companionTestSessionKey(agentId: string): string {
  return `agent:${agentId.trim() || "main"}:clawmate-companion-test:${crypto.randomUUID()}`;
}

export function companionTestMessageId(sessionKey: string): string {
  const digest = crypto.createHash("sha256").update(sessionKey).digest("hex").slice(0, 32);
  return `companion-test:${digest}`;
}

export function companionTestPrompt(testToken: string): string {
  return [
    "这是用户刚刚明确点击发起的一次陪伴问候功能测试，不是正式的随机触发。",
    `先调用 clawmate_companion，action=presence_test_gate，testToken=${testToken}。`,
    "若工具没有返回 allowed=true，直接结束且不要发送消息。",
    "若 allowed=true：以朋友式闲聊写一条不超过两句话的中文问候；结合已注入的角色心情或世界状态自然开场，可以有一个轻松动作或表情，但不要谈完成率、逾期或计划。",
    "发送前必须调用 clawmate_companion，action=presence_message，source=random，content 填完整正文；随后只发送完全相同的正文，不要解释这是测试，也不要输出工具调用过程。",
  ].join("\n");
}
