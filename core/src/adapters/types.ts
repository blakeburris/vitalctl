import type { PodSide } from "../config.js";

export interface PodStatus {
  adapter: string;
  powered: boolean;
  side: PodSide;
  level: number;
  targetLevel: number;
  currentTempF: number | null;
  targetTempF: number | null;
  sides: Partial<Record<PodSide, { powered: boolean; level: number }>>;
  raw?: unknown;
  error?: string;
}

export interface PodAdapter {
  readonly name: string;
  status(side?: PodSide): Promise<PodStatus>;
  powerOn(side: PodSide): Promise<PodStatus>;
  powerOff(side: PodSide): Promise<PodStatus>;
  setTemp(level: number, side: PodSide): Promise<PodStatus>;
}

export function clampLevel(level: number): number {
  if (!Number.isFinite(level)) {
    throw new Error("Temperature level must be a number");
  }
  const rounded = Math.round(level);
  if (rounded < -100 || rounded > 100) {
    throw new Error("Temperature level must be between -100 and 100");
  }
  return rounded;
}

export function boundLevel(level: number): number {
  if (!Number.isFinite(level)) {
    return 0;
  }
  return Math.max(-100, Math.min(100, Math.round(level)));
}

export function assertSide(side: string): PodSide {
  if (side === "left" || side === "right" || side === "solo") {
    return side;
  }
  throw new Error("Side must be left, right, or solo");
}

export function levelToFahrenheit(level: number): number {
  return Math.round((82.5 + (level / 100) * 27.5) * 10) / 10;
}

export function fahrenheitToLevel(tempF: number): number {
  return boundLevel(((tempF - 82.5) / 27.5) * 100);
}
