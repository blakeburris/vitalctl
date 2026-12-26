export type PodSide = "left" | "right" | "solo";

export interface PodStatus {
  adapter: string;
  powered: boolean;
  side: PodSide;
  level: number;
  targetLevel: number;
  currentTempF: number | null;
  targetTempF: number | null;
  error?: string;
}

export interface SchedulePoint {
  id?: number;
  time: string;
  level: number;
  label?: string | null;
}

export interface ScheduleSnapshot {
  state: {
    enabled: boolean;
    paused: boolean;
    activeSide: PodSide;
  };
  profiles: {
    weekday: SchedulePoint[];
    weekend: SchedulePoint[];
  };
}

export interface ChecklistItem {
  id: number;
  name: string;
  sort_order: number;
  archived: number;
  completed?: boolean;
}

export interface ChecklistResponse {
  date: string;
  items: ChecklistItem[];
  summary: { date: string; total: number; completed: number; rate: number; streak: number };
  catalog: ChecklistItem[];
}

export interface CorrelationRow {
  itemId: number;
  name: string;
  daysOn: number;
  daysOff: number;
  recoveryDelta: number | null;
  hrvDelta: number | null;
  sleepMinDelta: number | null;
}

export interface TrendPoint {
  date: string;
  recovery: number | null;
  hrv: number | null;
  rhr: number | null;
  strain: number | null;
  asleepMin: number | null;
  lightMin: number | null;
  deepMin: number | null;
  remMin: number | null;
  awakeMin: number | null;
}

export interface WorkoutPoint {
  start: string;
  activity: string | null;
  durationMin: number | null;
  strain: number | null;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: {
      "content-type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error((body as { error?: string }).error || `Request failed: ${response.status}`);
  }
  return body as T;
}

export const api = {
  health: () => request<{ ok: boolean; demo: boolean; adapter: string }>("/api/health"),
  podStatus: () => request<PodStatus>("/api/pod/status"),
  podOn: (side: PodSide) => request<PodStatus>("/api/pod/on", { method: "POST", body: JSON.stringify({ side }) }),
  podOff: (side: PodSide) => request<PodStatus>("/api/pod/off", { method: "POST", body: JSON.stringify({ side }) }),
  podTemp: (level: number, side: PodSide) =>
    request<PodStatus>("/api/pod/temp", { method: "POST", body: JSON.stringify({ level, side }) }),
  podSide: (side: PodSide) => request("/api/pod/side", { method: "POST", body: JSON.stringify({ side }) }),
  warmup: () => request<ScheduleSnapshot>("/api/pod/warmup", { method: "POST" }),
  schedule: () => request<ScheduleSnapshot>("/api/schedule"),
  saveProfile: (profile: "weekday" | "weekend", points: SchedulePoint[]) =>
    request<ScheduleSnapshot>(`/api/schedule/${profile}`, {
      method: "PUT",
      body: JSON.stringify({ points }),
    }),
  pauseSchedule: () => request("/api/schedule/pause", { method: "POST" }),
  resumeSchedule: () => request("/api/schedule/resume", { method: "POST" }),
  checklist: (date: string) => request<ChecklistResponse>(`/api/checklist?date=${date}`),
  addItem: (name: string) => request("/api/checklist/items", { method: "POST", body: JSON.stringify({ name }) }),
  patchItem: (id: number, body: { name?: string; archived?: boolean }) =>
    request(`/api/checklist/items/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  reorder: (ids: number[]) => request("/api/checklist/reorder", { method: "POST", body: JSON.stringify({ ids }) }),
  complete: (id: number, date: string, completed: boolean) =>
    request<ChecklistResponse>("/api/checklist/complete", {
      method: "POST",
      body: JSON.stringify({ id, date, completed }),
    }),
  correlations: () => request<CorrelationRow[]>("/api/checklist/correlations"),
  trends: (days = 90) =>
    request<{ trends: TrendPoint[]; workouts: WorkoutPoint[]; summary: Record<string, number | null> }>(
      `/api/whoop/trends?days=${days}`,
    ),
};

export function levelToF(level: number): string {
  return (82.5 + (level / 100) * 27.5).toFixed(1);
}

export function todayLocal(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

export function shiftDate(date: string, days: number): string {
  const [year, month, day] = date.split("-").map(Number);
  const utc = new Date(Date.UTC(year, month - 1, day + days));
  return utc.toISOString().slice(0, 10);
}
