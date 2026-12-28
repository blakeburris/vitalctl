import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { describe, expect, it } from "vitest";
import {
  extractWhoopCsvsFromZip,
  importWhoopDir,
  importWhoopFiles,
} from "../src/db/whoop-import.js";
import { getPhysiologyStability, getWorkouts } from "../src/db/whoop-query.js";
import { csvNumber, parseCsv } from "../src/csv.js";
import { openTestDb, tempDir } from "./helpers.js";

const CYCLES = `Cycle start time,Cycle end time,Cycle timezone,Recovery score %,Resting heart rate (bpm),Heart rate variability (ms),Skin temp (celsius),Blood oxygen %,Day Strain,Energy burned (cal),Max HR (bpm),Average HR (bpm),Sleep onset,Wake onset,Sleep performance %,Respiratory rate (rpm),Asleep duration (min),In bed duration (min),Light sleep duration (min),Deep (SWS) duration (min),REM duration (min),Awake duration (min),Sleep need (min),Sleep debt (min),Sleep efficiency %,Sleep consistency %
2026-12-01 22:10:00,2026-12-02 06:40:00,UTC-05:00,78,52,64,33.4,96,12.4,2400,168,72,2026-12-01 22:20:00,2026-12-02 06:30:00,88,14.2,430,490,240,90,100,40,460,20,88,80
`;

const SLEEPS = `Cycle start time,Cycle end time,Cycle timezone,Sleep onset,Wake onset,Sleep performance %,Respiratory rate (rpm),Asleep duration (min),In bed duration (min),Light sleep duration (min),Deep (SWS) duration (min),REM duration (min),Awake duration (min),Sleep need (min),Sleep debt (min),Sleep efficiency %,Sleep consistency %,Nap
2026-12-01 22:10:00,2026-12-02 06:40:00,UTC-05:00,2026-12-01 22:20:00,2026-12-02 06:30:00,88,14.2,430,490,240,90,100,40,460,20,88,80,false
`;

const WORKOUTS = `Cycle start time,Cycle end time,Cycle timezone,Workout start time,Workout end time,Duration (min),Activity name,Activity Strain,Energy burned (cal),Max HR (bpm),Average HR (bpm),HR Zone 1 %,HR Zone 2 %,HR Zone 3 %,HR Zone 4 %,HR Zone 5 %,GPS enabled
2026-12-01 22:10:00,2026-12-02 06:40:00,UTC-05:00,2026-12-02 17:00:00,2026-12-02 17:40:00,40,Running,10.2,420,172,148,10,40,30,15,5,true
`;

const JOURNAL = `Cycle start time,Cycle end time,Cycle timezone,Question text,Answered yes,Notes
2026-12-01 22:10:00,2026-12-02 06:40:00,UTC-05:00,Magnesium,true,
`;

describe("WHOOP CSV importer", () => {
  it("parses quoted CSV fields", () => {
    const rows = parseCsv('a,b\n"hello, world","x""y"\n');
    expect(rows).toEqual([{ a: "hello, world", b: 'x"y' }]);
  });

  it("imports all four export files and stays idempotent", () => {
    const { db } = openTestDb();
    const dir = tempDir("whoop-");
    fs.writeFileSync(path.join(dir, "physiological_cycles.csv"), CYCLES);
    fs.writeFileSync(path.join(dir, "sleeps.csv"), SLEEPS);
    fs.writeFileSync(path.join(dir, "workouts.csv"), WORKOUTS);
    fs.writeFileSync(path.join(dir, "journal_entries.csv"), JOURNAL);

    const first = importWhoopDir(db, dir);
    expect(first.totals).toEqual({
      physiological_cycles: 1,
      sleeps: 1,
      workouts: 1,
      journal_entries: 1,
    });

    const second = importWhoopDir(db, dir);
    expect(second.totals).toEqual(first.totals);

    const cycle = db.get<{ recovery_score: number; hrv_ms: number }>(
      "SELECT recovery_score, hrv_ms FROM physiological_cycles",
    );
    expect(cycle?.recovery_score).toBe(78);
    expect(cycle?.hrv_ms).toBe(64);
    db.close();
  });

  it("returns empty totals when the directory is missing", () => {
    const { db } = openTestDb();
    const result = importWhoopDir(db, path.join(tempDir(), "missing"));
    expect(result.files).toEqual([]);
    expect(result.totals.physiological_cycles).toBe(0);
    db.close();
  });

  it("parses formatted CSV numbers and keeps historical workouts in window", () => {
    expect(csvNumber("2,400")).toBe(2400);
    expect(csvNumber("88%")).toBe(88);

    const { db } = openTestDb();
    const dir = tempDir("whoop-old-");
    fs.writeFileSync(
      path.join(dir, "workouts.csv"),
      `Cycle start time,Cycle end time,Cycle timezone,Workout start time,Workout end time,Duration (min),Activity name,Activity Strain,Energy burned (cal),Max HR (bpm),Average HR (bpm),HR Zone 1 %,HR Zone 2 %,HR Zone 3 %,HR Zone 4 %,HR Zone 5 %,GPS enabled
2024-01-01 22:10:00,2024-01-02 06:40:00,UTC-05:00,2024-01-02 17:00:00,2024-01-02 17:40:00,40,Running,10.2,420,172,148,10,40,30,15,5,true
`,
    );
    importWhoopDir(db, dir);
    expect(getWorkouts(db, 90).length).toBe(1);
    db.close();
  });

  it("extracts WHOOP CSVs from a ZIP buffer and computes physiology stability flags", () => {
    const zipBuf = makeMinimalZip([
      { name: "whoop-export/physiological_cycles.csv", content: CYCLES },
      { name: "whoop-export/sleeps.csv", content: SLEEPS },
      { name: "ignored.txt", content: "skip me" },
    ]);
    const extracted = extractWhoopCsvsFromZip(zipBuf);
    expect(extracted.map((f) => f.name)).toEqual(["physiological_cycles.csv", "sleeps.csv"]);

    const { db } = openTestDb();
    const res = importWhoopFiles(db, extracted);
    expect(res.totals.physiological_cycles).toBe(1);
    expect(res.totals.sleeps).toBe(1);

    // Add a second cycle with elevated RHR, skin temp, and resp rate to trigger elevated flag.
    db.run(
      `INSERT INTO physiological_cycles (
        cycle_start, cycle_end, wake_onset, recovery_score, resting_hr, hrv_ms,
        skin_temp_c, spo2, respiratory_rate, asleep_min, sleep_efficiency, sleep_debt_min,
        sleep_consistency, imported_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        "2026-12-02 22:00:00",
        "2026-12-03 06:40:00",
        "2026-12-03 06:30:00",
        42,
        62,
        40,
        34.9,
        95.2,
        16.4,
        380,
        82,
        55,
        70,
        "now",
      ],
    );
    const stability = getPhysiologyStability(db, 30);
    expect(stability.flags.elevatedRhr).toBe(true);
    expect(stability.flags.elevatedSkinTemp).toBe(true);
    expect(stability.flags.elevatedRespRate).toBe(true);
    expect(stability.flags.status).toBe("elevated");
    db.close();
  });
});

function makeMinimalZip(entries: Array<{ name: string; content: string }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, "utf8");
    const rawBuf = Buffer.from(entry.content, "utf8");
    const compBuf = zlib.deflateRawSync(rawBuf);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(compBuf.length, 18);
    local.writeUInt32LE(rawBuf.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    localParts.push(local, nameBuf, compBuf);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(compBuf.length, 20);
    central.writeUInt32LE(rawBuf.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, nameBuf);

    offset += local.length + nameBuf.length + compBuf.length;
  }

  const cdBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}
