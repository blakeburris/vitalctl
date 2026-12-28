import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { csvBool, csvNumber, parseCsv, pick } from "../csv.js";
import { HealthDb } from "./client.js";

export interface ImportCounts {
  physiological_cycles: number;
  sleeps: number;
  workouts: number;
  journal_entries: number;
}

export interface ImportResult {
  dir: string;
  files: string[];
  upserted: ImportCounts;
  totals: ImportCounts;
}

export interface WhoopFileInput {
  name: string;
  content: string;
}

const ALLOWED_WHOOP_FILES = new Set([
  "physiological_cycles.csv",
  "sleeps.csv",
  "workouts.csv",
  "journal_entries.csv",
]);

const MAX_UNCOMPRESSED_TOTAL = 24 * 1024 * 1024;

export function extractWhoopCsvsFromZip(buffer: Buffer): WhoopFileInput[] {
  // Locate End of Central Directory record (signature 0x06054b50).
  const minOffset = Math.max(0, buffer.length - 65557);
  let eocdOffset = -1;
  for (let i = buffer.length - 22; i >= minOffset; i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error("Invalid ZIP archive");
  }

  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
  const cdOffset = buffer.readUInt32LE(eocdOffset + 16);
  const files: WhoopFileInput[] = [];
  let cursor = cdOffset;
  let totalUncompressed = 0;

  for (let i = 0; i < totalEntries; i += 1) {
    if (cursor + 46 > buffer.length || buffer.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error("Corrupted ZIP central directory");
    }
    const method = buffer.readUInt16LE(cursor + 10);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const uncompressedSize = buffer.readUInt32LE(cursor + 24);
    const nameLen = buffer.readUInt16LE(cursor + 28);
    const extraLen = buffer.readUInt16LE(cursor + 30);
    const commentLen = buffer.readUInt16LE(cursor + 32);
    const localHeaderOffset = buffer.readUInt32LE(cursor + 42);
    const rawName = buffer.subarray(cursor + 46, cursor + 46 + nameLen).toString("utf8");
    cursor += 46 + nameLen + extraLen + commentLen;

    const baseName = path.posix.basename(rawName.replace(/\\/g, "/")).toLowerCase();
    if (!ALLOWED_WHOOP_FILES.has(baseName)) continue;

    if (totalUncompressed + uncompressedSize > MAX_UNCOMPRESSED_TOTAL) {
      throw new Error("ZIP archive exceeds 24 MB uncompressed safety limit");
    }
    if (
      localHeaderOffset + 30 > buffer.length ||
      buffer.readUInt32LE(localHeaderOffset) !== 0x04034b50
    ) {
      throw new Error("Corrupted ZIP local file header");
    }
    const localNameLen = buffer.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buffer.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > buffer.length) {
      throw new Error("Truncated ZIP entry");
    }
    const rawData = buffer.subarray(dataStart, dataEnd);
    let contentBuf: Buffer;
    if (method === 0) {
      contentBuf = rawData;
    } else if (method === 8) {
      contentBuf = zlib.inflateRawSync(rawData, { maxOutputLength: MAX_UNCOMPRESSED_TOTAL });
    } else {
      throw new Error(`Unsupported ZIP compression method: ${method}`);
    }
    totalUncompressed += contentBuf.length;
    files.push({ name: baseName, content: contentBuf.toString("utf8") });
  }

  return files;
}

export function importWhoopFiles(
  db: HealthDb,
  inputs: WhoopFileInput[],
  sourceLabel = "browser-upload",
): ImportResult {
  const files: string[] = [];
  const upserted: ImportCounts = {
    physiological_cycles: 0,
    sleeps: 0,
    workouts: 0,
    journal_entries: 0,
  };
  const now = new Date().toISOString();

  for (const input of inputs) {
    const baseName = path.posix.basename(String(input.name || "").replace(/\\/g, "/")).toLowerCase();
    const text = String(input.content ?? "");
    if (!text.trim()) continue;

    if (baseName === "physiological_cycles.csv") {
      files.push(baseName);
      upserted.physiological_cycles += importCycles(db, text, now);
    } else if (baseName === "sleeps.csv") {
      files.push(baseName);
      upserted.sleeps += importSleeps(db, text, now);
    } else if (baseName === "workouts.csv") {
      files.push(baseName);
      upserted.workouts += importWorkouts(db, text, now);
    } else if (baseName === "journal_entries.csv") {
      files.push(baseName);
      upserted.journal_entries += importJournal(db, text, now);
    }
  }

  return { dir: sourceLabel, files, upserted, totals: countTables(db) };
}

export function importWhoopDir(db: HealthDb, dir: string): ImportResult {
  const files: string[] = [];
  const upserted: ImportCounts = {
    physiological_cycles: 0,
    sleeps: 0,
    workouts: 0,
    journal_entries: 0,
  };

  if (!fs.existsSync(dir)) {
    return { dir, files, upserted, totals: countTables(db) };
  }

  const now = new Date().toISOString();

  const cyclesPath = path.join(dir, "physiological_cycles.csv");
  if (fs.existsSync(cyclesPath)) {
    files.push("physiological_cycles.csv");
    upserted.physiological_cycles = importCycles(db, fs.readFileSync(cyclesPath, "utf8"), now);
  }

  const sleepsPath = path.join(dir, "sleeps.csv");
  if (fs.existsSync(sleepsPath)) {
    files.push("sleeps.csv");
    upserted.sleeps = importSleeps(db, fs.readFileSync(sleepsPath, "utf8"), now);
  }

  const workoutsPath = path.join(dir, "workouts.csv");
  if (fs.existsSync(workoutsPath)) {
    files.push("workouts.csv");
    upserted.workouts = importWorkouts(db, fs.readFileSync(workoutsPath, "utf8"), now);
  }

  const journalPath = path.join(dir, "journal_entries.csv");
  if (fs.existsSync(journalPath)) {
    files.push("journal_entries.csv");
    upserted.journal_entries = importJournal(db, fs.readFileSync(journalPath, "utf8"), now);
  }

  return { dir, files, upserted, totals: countTables(db) };
}

function countTables(db: HealthDb): ImportCounts {
  return {
    physiological_cycles: db.get<{ n: number }>("SELECT COUNT(*) AS n FROM physiological_cycles")?.n ?? 0,
    sleeps: db.get<{ n: number }>("SELECT COUNT(*) AS n FROM sleeps")?.n ?? 0,
    workouts: db.get<{ n: number }>("SELECT COUNT(*) AS n FROM workouts")?.n ?? 0,
    journal_entries: db.get<{ n: number }>("SELECT COUNT(*) AS n FROM journal_entries")?.n ?? 0,
  };
}

function importCycles(db: HealthDb, text: string, now: string): number {
  const rows = parseCsv(text);
  let count = 0;
  db.transaction(() => {
    for (const row of rows) {
      const cycleStart = pick(row, ["Cycle start time"]);
      if (!cycleStart) continue;
      db.run(
        `INSERT INTO physiological_cycles (
          cycle_start, cycle_end, timezone, recovery_score, resting_hr, hrv_ms, skin_temp_c, spo2,
          day_strain, energy_cal, max_hr, avg_hr, sleep_onset, wake_onset, sleep_performance,
          respiratory_rate, asleep_min, in_bed_min, light_min, deep_min, rem_min, awake_min,
          sleep_need_min, sleep_debt_min, sleep_efficiency, sleep_consistency, imported_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(cycle_start) DO UPDATE SET
          cycle_end=excluded.cycle_end, timezone=excluded.timezone, recovery_score=excluded.recovery_score,
          resting_hr=excluded.resting_hr, hrv_ms=excluded.hrv_ms, skin_temp_c=excluded.skin_temp_c,
          spo2=excluded.spo2, day_strain=excluded.day_strain, energy_cal=excluded.energy_cal,
          max_hr=excluded.max_hr, avg_hr=excluded.avg_hr, sleep_onset=excluded.sleep_onset,
          wake_onset=excluded.wake_onset, sleep_performance=excluded.sleep_performance,
          respiratory_rate=excluded.respiratory_rate, asleep_min=excluded.asleep_min,
          in_bed_min=excluded.in_bed_min, light_min=excluded.light_min, deep_min=excluded.deep_min,
          rem_min=excluded.rem_min, awake_min=excluded.awake_min, sleep_need_min=excluded.sleep_need_min,
          sleep_debt_min=excluded.sleep_debt_min, sleep_efficiency=excluded.sleep_efficiency,
          sleep_consistency=excluded.sleep_consistency, imported_at=excluded.imported_at`,
        [
          cycleStart,
          pick(row, ["Cycle end time"]) || null,
          pick(row, ["Cycle timezone"]) || null,
          csvNumber(pick(row, ["Recovery score %"])),
          csvNumber(pick(row, ["Resting heart rate (bpm)"])),
          csvNumber(pick(row, ["Heart rate variability (ms)"])),
          csvNumber(pick(row, ["Skin temp (celsius)"])),
          csvNumber(pick(row, ["Blood oxygen %"])),
          csvNumber(pick(row, ["Day Strain"])),
          csvNumber(pick(row, ["Energy burned (cal)"])),
          csvNumber(pick(row, ["Max HR (bpm)"])),
          csvNumber(pick(row, ["Average HR (bpm)"])),
          pick(row, ["Sleep onset"]) || null,
          pick(row, ["Wake onset"]) || null,
          csvNumber(pick(row, ["Sleep performance %"])),
          csvNumber(pick(row, ["Respiratory rate (rpm)"])),
          csvNumber(pick(row, ["Asleep duration (min)"])),
          csvNumber(pick(row, ["In bed duration (min)"])),
          csvNumber(pick(row, ["Light sleep duration (min)"])),
          csvNumber(pick(row, ["Deep (SWS) duration (min)"])),
          csvNumber(pick(row, ["REM duration (min)"])),
          csvNumber(pick(row, ["Awake duration (min)"])),
          csvNumber(pick(row, ["Sleep need (min)"])),
          csvNumber(pick(row, ["Sleep debt (min)"])),
          csvNumber(pick(row, ["Sleep efficiency %"])),
          csvNumber(pick(row, ["Sleep consistency %"])),
          now,
        ],
      );
      count += 1;
    }
  });
  return count;
}

function importSleeps(db: HealthDb, text: string, now: string): number {
  const rows = parseCsv(text);
  let count = 0;
  db.transaction(() => {
    for (const row of rows) {
      const cycleStart = pick(row, ["Cycle start time"]);
      const onset = pick(row, ["Sleep onset"]);
      if (!cycleStart && !onset) continue;
      const nap = csvBool(pick(row, ["Nap"])) ?? 0;
      const id = `${cycleStart}|${onset}|${nap}`;
      db.run(
        `INSERT INTO sleeps (
          id, cycle_start, cycle_end, timezone, sleep_onset, wake_onset, sleep_performance,
          respiratory_rate, asleep_min, in_bed_min, light_min, deep_min, rem_min, awake_min,
          sleep_need_min, sleep_debt_min, sleep_efficiency, sleep_consistency, nap, imported_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          cycle_end=excluded.cycle_end, timezone=excluded.timezone, wake_onset=excluded.wake_onset,
          sleep_performance=excluded.sleep_performance, respiratory_rate=excluded.respiratory_rate,
          asleep_min=excluded.asleep_min, in_bed_min=excluded.in_bed_min, light_min=excluded.light_min,
          deep_min=excluded.deep_min, rem_min=excluded.rem_min, awake_min=excluded.awake_min,
          sleep_need_min=excluded.sleep_need_min, sleep_debt_min=excluded.sleep_debt_min,
          sleep_efficiency=excluded.sleep_efficiency, sleep_consistency=excluded.sleep_consistency,
          nap=excluded.nap, imported_at=excluded.imported_at`,
        [
          id,
          cycleStart || null,
          pick(row, ["Cycle end time"]) || null,
          pick(row, ["Cycle timezone"]) || null,
          onset || null,
          pick(row, ["Wake onset"]) || null,
          csvNumber(pick(row, ["Sleep performance %"])),
          csvNumber(pick(row, ["Respiratory rate (rpm)"])),
          csvNumber(pick(row, ["Asleep duration (min)"])),
          csvNumber(pick(row, ["In bed duration (min)"])),
          csvNumber(pick(row, ["Light sleep duration (min)"])),
          csvNumber(pick(row, ["Deep (SWS) duration (min)"])),
          csvNumber(pick(row, ["REM duration (min)"])),
          csvNumber(pick(row, ["Awake duration (min)"])),
          csvNumber(pick(row, ["Sleep need (min)"])),
          csvNumber(pick(row, ["Sleep debt (min)"])),
          csvNumber(pick(row, ["Sleep efficiency %"])),
          csvNumber(pick(row, ["Sleep consistency %"])),
          nap,
          now,
        ],
      );
      count += 1;
    }
  });
  return count;
}

function importWorkouts(db: HealthDb, text: string, now: string): number {
  const rows = parseCsv(text);
  let count = 0;
  db.transaction(() => {
    for (const row of rows) {
      const start = pick(row, ["Workout start time"]);
      const activity = pick(row, ["Activity name"]);
      if (!start) continue;
      const id = `${start}|${activity}`;
      db.run(
        `INSERT INTO workouts (
          id, cycle_start, cycle_end, timezone, workout_start, workout_end, duration_min,
          activity_name, activity_strain, energy_cal, max_hr, avg_hr, hr_zone_1, hr_zone_2,
          hr_zone_3, hr_zone_4, hr_zone_5, gps_enabled, imported_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          cycle_start=excluded.cycle_start, cycle_end=excluded.cycle_end, timezone=excluded.timezone,
          workout_end=excluded.workout_end, duration_min=excluded.duration_min,
          activity_strain=excluded.activity_strain, energy_cal=excluded.energy_cal,
          max_hr=excluded.max_hr, avg_hr=excluded.avg_hr, hr_zone_1=excluded.hr_zone_1,
          hr_zone_2=excluded.hr_zone_2, hr_zone_3=excluded.hr_zone_3, hr_zone_4=excluded.hr_zone_4,
          hr_zone_5=excluded.hr_zone_5, gps_enabled=excluded.gps_enabled, imported_at=excluded.imported_at`,
        [
          id,
          pick(row, ["Cycle start time"]) || null,
          pick(row, ["Cycle end time"]) || null,
          pick(row, ["Cycle timezone"]) || null,
          start,
          pick(row, ["Workout end time"]) || null,
          csvNumber(pick(row, ["Duration (min)"])),
          activity || null,
          csvNumber(pick(row, ["Activity Strain"])),
          csvNumber(pick(row, ["Energy burned (cal)"])),
          csvNumber(pick(row, ["Max HR (bpm)"])),
          csvNumber(pick(row, ["Average HR (bpm)"])),
          csvNumber(pick(row, ["HR Zone 1 %"])),
          csvNumber(pick(row, ["HR Zone 2 %"])),
          csvNumber(pick(row, ["HR Zone 3 %"])),
          csvNumber(pick(row, ["HR Zone 4 %"])),
          csvNumber(pick(row, ["HR Zone 5 %"])),
          csvBool(pick(row, ["GPS enabled"])),
          now,
        ],
      );
      count += 1;
    }
  });
  return count;
}

function importJournal(db: HealthDb, text: string, now: string): number {
  const rows = parseCsv(text);
  let count = 0;
  db.transaction(() => {
    for (const row of rows) {
      const cycleStart = pick(row, ["Cycle start time"]);
      const question = pick(row, ["Question text"]);
      if (!cycleStart || !question) continue;
      const id = `${cycleStart}|${question}`;
      db.run(
        `INSERT INTO journal_entries (
          id, cycle_start, cycle_end, timezone, question_text, answered_yes, notes, imported_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          cycle_end=excluded.cycle_end, timezone=excluded.timezone,
          answered_yes=excluded.answered_yes, notes=excluded.notes, imported_at=excluded.imported_at`,
        [
          id,
          cycleStart,
          pick(row, ["Cycle end time"]) || null,
          pick(row, ["Cycle timezone"]) || null,
          question,
          csvBool(pick(row, ["Answered yes", "Answered yes/no"])),
          pick(row, ["Notes"]) || null,
          now,
        ],
      );
      count += 1;
    }
  });
  return count;
}
