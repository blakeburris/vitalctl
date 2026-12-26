import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const demoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "demo");
fs.mkdirSync(demoDir, { recursive: true });

function mulberry32(seed) {
  return function rand() {
    let t = (seed += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rand = mulberry32(20261226);
const pick = (n) => Math.floor(rand() * n);
const around = (base, spread) => Math.round((base + (rand() - 0.5) * spread) * 10) / 10;

function stamp(date, hours, minutes) {
  const d = new Date(date);
  d.setHours(hours, minutes, 0, 0);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${y}-${m}-${day} ${hh}:${mm}:00`;
}

const days = 90;
const end = new Date("2026-12-25T00:00:00");
const cycles = [];
const sleeps = [];
const workouts = [];
const journal = [];
const questions = [
  "Read in bed",
  "Ate late",
  "Alcohol",
  "Stretched",
  "Screen before bed",
];
const activities = ["Running", "Cycling", "Strength", "Walking", "Yoga"];

for (let i = days - 1; i >= 0; i -= 1) {
  const wakeDay = new Date(end);
  wakeDay.setDate(end.getDate() - i);
  const startDay = new Date(wakeDay);
  startDay.setDate(wakeDay.getDate() - 1);

  const weekend = wakeDay.getDay() === 0 || wakeDay.getDay() === 6;
  const recovery = Math.max(28, Math.min(98, Math.round(around(weekend ? 74 : 68, 28))));
  const hrv = Math.max(28, Math.round(around(58 + (recovery - 70) * 0.4, 16)));
  const rhr = Math.max(44, Math.round(around(54 - (recovery - 70) * 0.08, 6)));
  const asleep = Math.round(around(weekend ? 455 : 425, 70));
  const light = Math.round(asleep * 0.52);
  const deep = Math.round(asleep * 0.2);
  const rem = Math.max(40, asleep - light - deep);
  const awake = Math.round(around(38, 20));
  const inBed = asleep + awake;
  const strain = around(weekend ? 9.5 : 12.2, 6);
  const onsetH = 21 + pick(2);
  const onsetM = pick(50);
  const wakeH = weekend ? 7 : 6;
  const wakeM = 10 + pick(40);

  const cycleStart = stamp(startDay, onsetH, onsetM);
  const sleepOnset = stamp(startDay, onsetH, Math.min(59, onsetM + 8));
  const wakeOnset = stamp(wakeDay, wakeH, wakeM);
  const cycleEnd = stamp(wakeDay, wakeH, Math.min(59, wakeM + 12));

  cycles.push([
    cycleStart, cycleEnd, "UTC-05:00", recovery, rhr, hrv, around(33.5, 0.6), around(96.2, 1.4),
    strain, Math.round(around(2300, 400)), Math.round(around(168, 16)), Math.round(around(68, 10)),
    sleepOnset, wakeOnset, Math.round(around(86, 14)), around(14.4, 1.2), asleep, inBed, light, deep, rem, awake,
    Math.round(around(450, 30)), Math.round(around(25, 30)), Math.round(around(89, 8)), Math.round(around(78, 16)),
  ]);

  sleeps.push([
    cycleStart, cycleEnd, "UTC-05:00", sleepOnset, wakeOnset, Math.round(around(86, 14)), around(14.4, 1.2),
    asleep, inBed, light, deep, rem, awake, Math.round(around(450, 30)), Math.round(around(25, 30)),
    Math.round(around(89, 8)), Math.round(around(78, 16)), "false",
  ]);

  if (rand() > 0.18) {
    sleeps.push([
      cycleStart, cycleEnd, "UTC-05:00", stamp(wakeDay, 14, 10 + pick(20)), stamp(wakeDay, 14, 40 + pick(15)),
      Math.round(around(40, 10)), around(14.1, 0.8), Math.round(around(28, 10)), Math.round(around(34, 8)),
      18, 4, 6, 6, "", "", Math.round(around(80, 10)), "", "true",
    ]);
  }

  if (rand() > 0.35) {
    const activity = activities[pick(activities.length)];
    const duration = Math.round(around(42, 24));
    const startH = 16 + pick(3);
    workouts.push([
      cycleStart, cycleEnd, "UTC-05:00", stamp(wakeDay, startH, pick(40)), stamp(wakeDay, startH + 1, pick(40)),
      duration, activity, around(10, 5), Math.round(around(380, 160)), Math.round(around(170, 14)),
      Math.round(around(142, 16)), around(18, 10), around(36, 12), around(24, 10), around(14, 8), around(6, 6),
      activity === "Running" || activity === "Cycling" ? "true" : "false",
    ]);
  }

  for (const question of questions) {
    journal.push([
      cycleStart, cycleEnd, "UTC-05:00", question, rand() > 0.5 ? "true" : "false", "",
    ]);
  }
}

function writeCsv(name, headers, rows) {
  const lines = [headers.join(",")];
  for (const row of rows) {
    lines.push(row.map((value) => {
      const text = String(value ?? "");
      return text.includes(",") ? `"${text.replaceAll('"', '""')}"` : text;
    }).join(","));
  }
  fs.writeFileSync(path.join(demoDir, name), `${lines.join("\n")}\n`);
}

writeCsv("physiological_cycles.csv", [
  "Cycle start time", "Cycle end time", "Cycle timezone", "Recovery score %", "Resting heart rate (bpm)",
  "Heart rate variability (ms)", "Skin temp (celsius)", "Blood oxygen %", "Day Strain", "Energy burned (cal)",
  "Max HR (bpm)", "Average HR (bpm)", "Sleep onset", "Wake onset", "Sleep performance %", "Respiratory rate (rpm)",
  "Asleep duration (min)", "In bed duration (min)", "Light sleep duration (min)", "Deep (SWS) duration (min)",
  "REM duration (min)", "Awake duration (min)", "Sleep need (min)", "Sleep debt (min)", "Sleep efficiency %",
  "Sleep consistency %",
], cycles);

writeCsv("sleeps.csv", [
  "Cycle start time", "Cycle end time", "Cycle timezone", "Sleep onset", "Wake onset", "Sleep performance %",
  "Respiratory rate (rpm)", "Asleep duration (min)", "In bed duration (min)", "Light sleep duration (min)",
  "Deep (SWS) duration (min)", "REM duration (min)", "Awake duration (min)", "Sleep need (min)", "Sleep debt (min)",
  "Sleep efficiency %", "Sleep consistency %", "Nap",
], sleeps);

writeCsv("workouts.csv", [
  "Cycle start time", "Cycle end time", "Cycle timezone", "Workout start time", "Workout end time", "Duration (min)",
  "Activity name", "Activity Strain", "Energy burned (cal)", "Max HR (bpm)", "Average HR (bpm)", "HR Zone 1 %",
  "HR Zone 2 %", "HR Zone 3 %", "HR Zone 4 %", "HR Zone 5 %", "GPS enabled",
], workouts);

writeCsv("journal_entries.csv", [
  "Cycle start time", "Cycle end time", "Cycle timezone", "Question text", "Answered yes", "Notes",
], journal);

console.log(`wrote demo CSVs: ${cycles.length} cycles, ${sleeps.length} sleeps, ${workouts.length} workouts`);
