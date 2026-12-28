import type { SchedulePoint } from "../api";

export interface CurvePreset {
  id: "winter" | "summer" | "athlete";
  name: string;
  summary: string;
  weekday: SchedulePoint[];
  weekend: SchedulePoint[];
}

export const CURVE_PRESETS: CurvePreset[] = [
  {
    id: "winter",
    name: "Winter Warm-Up",
    summary: "Cozy +25 pre-heat, deep −35 dip, warm +15 wake",
    weekday: [
      { time: "21:30", level: 25, label: "Winter pre-heat" },
      { time: "23:00", level: -35, label: "Deep-sleep cool dip" },
      { time: "06:00", level: 15, label: "Warm wake-up" },
    ],
    weekend: [
      { time: "22:00", level: 25, label: "Winter pre-heat" },
      { time: "23:30", level: -30, label: "Deep-sleep cool dip" },
      { time: "07:30", level: 15, label: "Warm wake-up" },
    ],
  },
  {
    id: "summer",
    name: "Summer Deep Cool",
    summary: "Crisp −20 onset, −50 deep cool, neutral wake",
    weekday: [
      { time: "21:30", level: -20, label: "Cool bedtime" },
      { time: "23:00", level: -50, label: "Deep cool hold" },
      { time: "06:00", level: 0, label: "Neutral wake" },
    ],
    weekend: [
      { time: "22:00", level: -20, label: "Cool bedtime" },
      { time: "23:30", level: -45, label: "Deep cool hold" },
      { time: "07:30", level: 0, label: "Neutral wake" },
    ],
  },
  {
    id: "athlete",
    name: "Athlete Recovery",
    summary: "Neutral onset, −45 slow-wave drop, −15 REM, +20 wake",
    weekday: [
      { time: "21:30", level: 0, label: "Wind-down" },
      { time: "22:45", level: -45, label: "Slow-wave drop" },
      { time: "03:00", level: -15, label: "REM stabilization" },
      { time: "06:15", level: 20, label: "Thermal wake" },
    ],
    weekend: [
      { time: "22:00", level: 0, label: "Wind-down" },
      { time: "23:15", level: -40, label: "Slow-wave drop" },
      { time: "03:30", level: -15, label: "REM stabilization" },
      { time: "07:30", level: 20, label: "Thermal wake" },
    ],
  },
];
