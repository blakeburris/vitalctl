import type { PodSide } from "../config.js";
import {
  clampLevel,
  fahrenheitToLevel,
  levelToFahrenheit,
  type PodAdapter,
  type PodStatus,
} from "./types.js";

interface FreeSleepSide {
  currentTemperatureF?: number;
  targetTemperatureF?: number;
  isOn?: boolean;
}

interface FreeSleepStatus {
  left?: FreeSleepSide;
  right?: FreeSleepSide;
}

/**
 * Phase 2 adapter for throwaway31265/free-sleep.
 * LAN HTTP client scaffolding is in place so VITALCTL_ADAPTER=freesleep can
 * replace eightctl without UI changes. Bed-sensor ingestion stays Phase 2.
 */
export class FreeSleepAdapter implements PodAdapter {
  readonly name = "freesleep";
  private readonly baseUrl: string;
  private readonly timeoutMs: number;

  constructor(baseUrl: string, timeoutMs = 8000) {
    this.baseUrl = baseUrl.replace(/\/$/, "");
    this.timeoutMs = timeoutMs;
  }

  async status(side: PodSide = "solo"): Promise<PodStatus> {
    const payload = await this.request<FreeSleepStatus>("GET", "/api/deviceStatus");
    return this.toStatus(payload, side);
  }

  async powerOn(side: PodSide): Promise<PodStatus> {
    await this.request("POST", "/api/deviceStatus", this.sidePatch(side, { isOn: true }));
    return this.status(side);
  }

  async powerOff(side: PodSide): Promise<PodStatus> {
    await this.request("POST", "/api/deviceStatus", this.sidePatch(side, { isOn: false }));
    return this.status(side);
  }

  async setTemp(level: number, side: PodSide): Promise<PodStatus> {
    const tempF = levelToFahrenheit(clampLevel(level));
    await this.request(
      "POST",
      "/api/deviceStatus",
      this.sidePatch(side, { isOn: true, targetTemperatureF: tempF }),
    );
    return this.status(side);
  }

  /** Phase 2: ingest Free Sleep vitals into health.db. */
  async fetchVitals(): Promise<unknown> {
    return this.request("GET", "/api/metrics/vitals");
  }

  private sidePatch(
    side: PodSide,
    patch: FreeSleepSide,
  ): Record<string, FreeSleepSide> {
    if (side === "solo") {
      return { left: patch, right: patch };
    }
    return { [side]: patch };
  }

  private toStatus(payload: FreeSleepStatus, side: PodSide): PodStatus {
    const left = payload.left ?? {};
    const right = payload.right ?? {};
    const chosen =
      side === "right"
        ? right
        : side === "left"
          ? left
          : left.isOn || left.targetTemperatureF !== undefined
            ? left
            : right;
    const targetF = chosen.targetTemperatureF ?? 82.5;
    const currentF = chosen.currentTemperatureF ?? targetF;
    const level = fahrenheitToLevel(targetF);
    return {
      adapter: this.name,
      powered: Boolean(chosen.isOn),
      side,
      level,
      targetLevel: level,
      currentTempF: currentF,
      targetTempF: targetF,
      sides: {
        left: {
          powered: Boolean(left.isOn),
          level: fahrenheitToLevel(left.targetTemperatureF ?? 82.5),
        },
        right: {
          powered: Boolean(right.isOn),
          level: fahrenheitToLevel(right.targetTemperatureF ?? 82.5),
        },
      },
      raw: payload,
    };
  }

  private async request<T>(method: string, pathname: string, body?: unknown): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await fetch(`${this.baseUrl}${pathname}`, {
        method,
        headers: body ? { "content-type": "application/json" } : undefined,
        body: body ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new Error(`Free Sleep ${method} ${pathname} failed (${response.status})`);
      }
      if (response.status === 204) {
        return {} as T;
      }
      const text = await response.text();
      return (text ? JSON.parse(text) : {}) as T;
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") {
        throw new Error(`Free Sleep request timed out: ${this.baseUrl}`);
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }
}
