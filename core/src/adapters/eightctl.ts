import { spawn } from "node:child_process";
import type { PodSide } from "../config.js";
import {
  clampLevel,
  levelToFahrenheit,
  type PodAdapter,
  type PodStatus,
} from "./types.js";

export interface EightctlOptions {
  bin?: string;
  timeoutMs?: number;
  maxRetries?: number;
  runner?: CommandRunner;
  sleep?: (ms: number) => Promise<void>;
}

export interface CommandResult {
  code: number;
  stdout: string;
  stderr: string;
}

export type CommandRunner = (
  bin: string,
  args: string[],
  timeoutMs: number,
) => Promise<CommandResult>;

const RATE_LIMIT_RE = /rate.?limit|too many requests|429|quota/i;

export class EightctlAdapter implements PodAdapter {
  readonly name = "eightctl";
  private readonly bin: string;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly runner: CommandRunner;
  private readonly sleepFn: (ms: number) => Promise<void>;
  private chain: Promise<unknown> = Promise.resolve();

  constructor(options: EightctlOptions = {}) {
    this.bin = options.bin ?? "eightctl";
    this.timeoutMs = options.timeoutMs ?? 20000;
    this.maxRetries = options.maxRetries ?? 3;
    this.runner = options.runner ?? runCommand;
    this.sleepFn = options.sleep ?? sleep;
  }

  async status(side?: PodSide): Promise<PodStatus> {
    const args = ["status", "--output", "json"];
    if (side) {
      args.push("--side", side);
    }
    const result = await this.exec(args);
    return parseStatus(result.stdout, side ?? "solo");
  }

  async powerOn(side: PodSide): Promise<PodStatus> {
    await this.exec(["on", "--side", side]);
    return this.status(side);
  }

  async powerOff(side: PodSide): Promise<PodStatus> {
    await this.exec(["off", "--side", side]);
    return this.status(side);
  }

  async setTemp(level: number, side: PodSide): Promise<PodStatus> {
    const next = clampLevel(level);
    const args =
      next < 0
        ? ["temp", "--side", side, "--", String(next)]
        : ["temp", "--side", side, String(next)];
    await this.exec(args);
    return this.status(side);
  }

  private exec(args: string[]): Promise<CommandResult> {
    const run = this.chain.then(() => this.execWithBackoff(args));
    this.chain = run.catch(() => undefined);
    return run;
  }

  private async execWithBackoff(args: string[]): Promise<CommandResult> {
    let lastError: Error | undefined;
    for (let attempt = 0; attempt <= this.maxRetries; attempt += 1) {
      try {
        const result = await this.runner(this.bin, args, this.timeoutMs);
        if (result.code === 0) {
          return result;
        }
        const message = (result.stderr || result.stdout || `eightctl exited ${result.code}`).trim();
        if (RATE_LIMIT_RE.test(message) && attempt < this.maxRetries) {
          await this.sleepFn(backoffMs(attempt));
          continue;
        }
        throw new Error(sanitizeCliError(message));
      } catch (error) {
        lastError = error instanceof Error ? error : new Error(String(error));
        if (RATE_LIMIT_RE.test(lastError.message) && attempt < this.maxRetries) {
          await this.sleepFn(backoffMs(attempt));
          continue;
        }
        throw lastError;
      }
    }
    throw lastError ?? new Error("eightctl failed");
  }
}

const MAX_OUTPUT_BYTES = 256 * 1024;

export function runCommand(
  bin: string,
  args: string[],
  timeoutMs: number,
): Promise<CommandResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, {
      shell: false,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    let killTimer: NodeJS.Timeout | null = null;

    const finish = (cb: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (killTimer) clearTimeout(killTimer);
      cb();
    };

    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      killTimer = setTimeout(() => {
        try {
          child.kill("SIGKILL");
        } catch {
          // process already exited
        }
      }, 2000);
      killTimer.unref?.();
      finish(() => reject(new Error(`eightctl timed out after ${timeoutMs}ms`)));
    }, timeoutMs);

    child.stdout.on("data", (chunk) => {
      if (stdout.length < MAX_OUTPUT_BYTES) {
        stdout += String(chunk).slice(0, MAX_OUTPUT_BYTES - stdout.length);
      }
    });
    child.stderr.on("data", (chunk) => {
      if (stderr.length < MAX_OUTPUT_BYTES) {
        stderr += String(chunk).slice(0, MAX_OUTPUT_BYTES - stderr.length);
      }
    });
    child.on("error", (error) => {
      finish(() => {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
          reject(new Error("eightctl is not installed or not on PATH"));
          return;
        }
        reject(error);
      });
    });
    child.on("close", (code) => {
      finish(() => resolve({ code: code ?? 1, stdout, stderr }));
    });
  });
}

function parseStatus(stdout: string, fallbackSide: PodSide): PodStatus {
  const trimmed = stdout.trim();
  if (!trimmed) {
    throw new Error("eightctl returned empty status output");
  }

  let parsed: unknown = null;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    parsed = parseTableStatus(trimmed);
  }

  const rows = Array.isArray(parsed) ? parsed : parsed ? [parsed] : [];
  const sides: PodStatus["sides"] = {};
  let reportedCurrentF: number | null = null;
  let validRows = 0;

  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const record = row as Record<string, unknown>;
    const hasKnownKey =
      "level" in record ||
      "Level" in record ||
      "mode" in record ||
      "Mode" in record ||
      "isOn" in record ||
      "side" in record;
    if (!hasKnownKey) continue;
    validRows += 1;

    const side = normalizeSide(String(record.side ?? record.Side ?? fallbackSide));
    const level = Number(record.level ?? record.Level ?? 0);
    const mode = String(record.mode ?? record.Mode ?? "").toLowerCase();
    const isOn =
      typeof record.isOn === "boolean"
        ? record.isOn
        : mode !== "off" && mode !== "";
    sides[side] = {
      powered: isOn,
      level: Number.isFinite(level) ? level : 0,
    };
    const tempVal = Number(
      record.currentTempF ?? record.currentTemperatureF ?? record.current_temp_f,
    );
    if (side === fallbackSide && Number.isFinite(tempVal)) {
      reportedCurrentF = tempVal;
    }
  }

  if (validRows === 0) {
    throw new Error("eightctl returned unrecognized status format");
  }

  const active = sides[fallbackSide] ?? sides.solo ?? sides.left ?? sides.right ?? {
    powered: false,
    level: 0,
  };

  return {
    adapter: "eightctl",
    powered: active.powered,
    side: fallbackSide,
    level: active.level,
    targetLevel: active.level,
    currentTempF: reportedCurrentF ?? (active.powered ? levelToFahrenheit(active.level) : null),
    targetTempF: levelToFahrenheit(active.level),
    sides,
    raw: parsed,
  };
}

function parseTableStatus(text: string): Record<string, unknown>[] {
  const lines = text.split("\n").map((line) => line.trim()).filter(Boolean);
  if (lines.length < 2) {
    return [];
  }
  const headers = lines[0].toLowerCase().split(/\s+/);
  return lines.slice(1).map((line) => {
    const cols = line.split(/\s+/);
    const row: Record<string, unknown> = {};
    headers.forEach((header, index) => {
      row[header] = cols[index];
    });
    return row;
  });
}

function normalizeSide(value: string): PodSide {
  const side = value.toLowerCase();
  if (side === "left" || side === "right" || side === "solo") {
    return side;
  }
  return "solo";
}

export function sanitizeCliError(message: string): string {
  return message
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]")
    .replace(/(password|token|secret|authorization|email)[=:]\s*\S+/gi, "$1=[redacted]")
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, "[redacted-email]")
    .slice(0, 500);
}

function backoffMs(attempt: number): number {
  return Math.min(8000, 500 * 2 ** attempt);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
