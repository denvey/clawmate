import { execFile } from "node:child_process";
import { ClawMateError } from "../errors";

export interface JsonCommandOptions {
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
  retries?: number;
  retryDelayMs?: number;
}

export type JsonCommandRunner = (
  command: string,
  args: string[],
  options?: JsonCommandOptions,
) => Promise<unknown>;

const SENSITIVE_VALUE_FLAGS = new Set(["--data", "--content", "--description", "--message"]);

function sensitiveArgValues(args: string[]): string[] {
  return args
    .map((value, index) => index > 0 && SENSITIVE_VALUE_FLAGS.has(args[index - 1]) ? value : undefined)
    .filter((value): value is string => Boolean(value));
}

function redactedOutput(output: string, args: string[]): string {
  return sensitiveArgValues(args).reduce(
    (current, value) => current.split(value).join("<redacted>"),
    output,
  );
}

function parseJsonOutput(output: string, args: string[] = []): unknown {
  const trimmed = output.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    const lines = trimmed.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    for (let index = lines.length - 1; index >= 0; index -= 1) {
      try {
        return JSON.parse(lines[index]);
      } catch {
        // Some CLIs print a short informational line before the JSON payload.
      }
    }
    throw new ClawMateError("CLI 返回的内容不是有效 JSON", {
      code: "XINMO_CLI_INVALID_JSON",
      details: { output: redactedOutput(trimmed, args).slice(0, 1000) },
    });
  }
}

function commandErrorMessage(
  error: NodeJS.ErrnoException & { stdout?: string; stderr?: string },
  args: string[],
): string {
  for (const output of [error.stderr, error.stdout]) {
    if (!output?.trim()) continue;
    try {
      const parsed = parseJsonOutput(output, args) as Record<string, unknown>;
      const nested = parsed?.error;
      if (nested && typeof nested === "object" && "message" in nested && typeof nested.message === "string") {
        return redactedOutput(nested.message, args);
      }
      if (typeof parsed?.message === "string") return redactedOutput(parsed.message, args);
    } catch {
      return redactedOutput(output.trim(), args).slice(0, 1000);
    }
  }
  return redactedOutput(error.message || "CLI 执行失败", args);
}

function redactedArgs(args: string[]): string[] {
  return args.map((value, index) => index > 0 && SENSITIVE_VALUE_FLAGS.has(args[index - 1]) ? "<redacted>" : value);
}

function runJsonCommandOnce(command: string, args: string[], options: JsonCommandOptions): Promise<unknown> {
  return new Promise((resolve, reject) => {
    execFile(
      command,
      args,
      {
        encoding: "utf8",
        maxBuffer: 10 * 1024 * 1024,
        timeout: options.timeoutMs ?? 30_000,
        env: { ...process.env, ...options.env },
      },
      (error, stdout, stderr) => {
        if (error) {
          const commandError = error as NodeJS.ErrnoException & { stdout?: string; stderr?: string };
          commandError.stdout = stdout;
          commandError.stderr = stderr;
          const message = commandErrorMessage(commandError, args);
          reject(new ClawMateError(message, {
            code: commandError.code === "ENOENT" ? "XINMO_CLI_NOT_FOUND" : "XINMO_CLI_FAILED",
            details: { command, args: redactedArgs(args), exitCode: "code" in error ? error.code : undefined },
            transient: commandError.code !== "ENOENT" && isTransientCliError(new Error(message)),
          }));
          return;
        }

        try {
          resolve(parseJsonOutput(stdout, args));
        } catch (parseError) {
          reject(parseError);
        }
      },
    );
  });
}

function isTransientCliError(error: unknown): boolean {
  return error instanceof Error && /timeout|timed out|tls handshake|network|temporar|connection reset|econnreset/i.test(error.message);
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export const runJsonCommand: JsonCommandRunner = async (command, args, options = {}) => {
  const retries = Math.max(0, options.retries ?? 0);
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await runJsonCommandOnce(command, args, options);
    } catch (error) {
      if (attempt >= retries || !isTransientCliError(error)) throw error;
      await delay((options.retryDelayMs ?? 500) * (attempt + 1));
    }
  }
};

export function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

export function asRecords(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.map(asRecord).filter((item) => Object.keys(item).length > 0) : [];
}
