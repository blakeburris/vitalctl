import fs from "node:fs";
import path from "node:path";
import { ensureParentDir } from "./config.js";

export interface StatusPoint {
  time: string;
  level: number;
  label?: string | null;
}

export interface StatusWhoopGlance {
  date: string;
  recovery: number | null;
  hrv: number | null;
  rhr: number | null;
  asleepMin: number | null;
}

export interface StatusChecklistGlance {
  date: string;
  completed: number;
  total: number;
  remaining: Array<{ id: number; name: string }>;
}

export interface StatusFile {
  updatedAt: string;
  adapter: string;
  demo: boolean;
  powered: boolean;
  side: string;
  scheduleMode?: "solo" | "dual";
  scheduledSide?: string;
  level: number;
  targetLevel: number;
  currentTempF: number | null;
  scheduleEnabled: boolean;
  schedulePaused: boolean;
  awayUntil?: string | null;
  activeAlert?: { id: number; severity: string; title: string; detail: string } | null;
  profile: string;
  activePoint: StatusPoint | null;
  nextPoint?: StatusPoint | null;
  whoop?: StatusWhoopGlance | null;
  checklist?: StatusChecklistGlance;
  dashboardUrl: string;
  error?: string;
}

export function writeStatusAtomic(filePath: string, status: StatusFile): void {
  ensureParentDir(filePath);
  const tmp = path.join(
    path.dirname(filePath),
    `.${path.basename(filePath)}.${process.pid}.tmp`,
  );
  fs.writeFileSync(tmp, `${JSON.stringify(status, null, 2)}\n`, "utf8");
  fs.renameSync(tmp, filePath);
}
