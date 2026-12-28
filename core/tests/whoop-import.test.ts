import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { importWhoopDir } from "../src/db/whoop-import.js";
import { getWorkouts } from "../src/db/whoop-query.js";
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
});
