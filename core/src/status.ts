import fs from "node:fs";
import path from "node:path";
import { ensureParentDir } from "./config.js";

export interface StatusFile {
  updatedAt: string;
  adapter: string;
  demo: boolean;
  powered: boolean;
  side: string;
  level: number;
  targetLevel: number;
  currentTempF: number | null;
  scheduleEnabled: boolean;
  schedulePaused: boolean;
  profile: string;
  activePoint: { time: string; level: number; label?: string | null } | null;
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

export function readStatusFile(filePath: string): StatusFile | null {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8")) as StatusFile;
  } catch {
    return null;
  }
}
