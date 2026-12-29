export type PodSide = "left" | "right" | "solo";

export interface HealthMeta {
  ok: boolean;
  demo: boolean;
  adapter: string;
  authRequired?: boolean;
  authenticated?: boolean;
}

export interface DoctorCheck {
  id: string;
  label: string;
  status: "ok" | "warn" | "error";
  detail: string;
}

export interface DoctorReport {
  ok: boolean;
  checkedAt: string;
  checks: DoctorCheck[];
}

export interface BackupSummary {
  path: string;
  fileName: string;
  sizeBytes: number;
  createdAt: string;
  totalBackups: number;
}

export interface PodStatus {
  adapter: string;
  powered: boolean;
  side: PodSide;
  level: number;
  targetLevel: number;
  currentTempF: number | null;
  targetTempF: number | null;
  sides?: Partial<Record<PodSide, { powered: boolean; level: number }>>;
  error?: string;
}

export interface SchedulePoint {
  id?: number;
  time: string;
  level: number;
  label?: string | null;
}

export type ScheduleMode = "solo" | "dual";

export interface ZoneScheduleState {
  side: PodSide;
  enabled: boolean;
  paused: boolean;
  awayUntil: string | null;
  lastAppliedAt: string | null;
  lastAppliedLevel: number | null;
  lastAppliedProfile: string | null;
  lastAppliedPoint: string | null;
}

export interface ScheduleState {
  mode: ScheduleMode;
  enabled: boolean;
  paused: boolean;
  activeSide: PodSide;
  scheduledSide: PodSide;
  awayUntil?: string | null;
  zones?: Record<PodSide, ZoneScheduleState>;
}

export interface PodAlert {
  id: number;
  createdAt: string;
  kind: string;
  severity: "info" | "warn" | "error";
  side: string | null;
  dedupeKey: string;
  title: string;
  detail: string;
  acknowledgedAt: string | null;
  resolvedAt: string | null;
}

export interface AutopilotRule {
  id: string;
  kind: "hrv_dip" | "elevated_rhr" | "high_strain" | "checklist_item";
  enabled: boolean;
  itemId?: number;
  threshold?: number;
  delta: number;
  note?: string;
}

export interface AutopilotConfig {
  side: PodSide;
  enabled: boolean;
  maxNightlyDelta: number;
  staleHours: number;
  biometricSource: string;
  useBiometrics: boolean;
  useChecklist: boolean;
  usePresenceAutoOff: boolean;
  presenceAbsentMin: number;
  rules: AutopilotRule[];
  updatedAt: string;
}

export interface AutopilotPreview {
  side: PodSide;
  profile: "weekday" | "weekend";
  enabled: boolean;
  maxNightlyDelta: number;
  staleHours: number;
  biometricSource: string;
  biometricsFresh: boolean;
  biometricsAgeHours: number | null;
  latestBiometricDate: string | null;
  rawDelta: number;
  cappedDelta: number;
  capped: boolean;
  triggeredRules: Array<{ ruleId: string; kind: string; delta: number; reason: string }>;
  skippedRules: Array<{ ruleId: string; kind: string; reason: string }>;
  stages: Array<{
    time: string;
    label: string | null;
    baseLevel: number;
    adjustedLevel: number;
    delta: number;
  }>;
}

export interface AutopilotLogEntry {
  id: number;
  at: string;
  side: PodSide;
  profile: string;
  pointTime: string;
  baseLevel: number;
  adjustedLevel: number;
  delta: number;
  applied: boolean;
  reasons: string[];
  skippedReasons: string[];
}

export interface ScheduleSnapshot {
  state: ScheduleState;
  mode?: ScheduleMode;
  side?: PodSide;
  zone?: ZoneScheduleState;
  zones?: Record<PodSide, ZoneScheduleState>;
  profiles: {
    weekday: SchedulePoint[];
    weekend: SchedulePoint[];
  };
  allProfiles?: Record<PodSide, { weekday: SchedulePoint[]; weekend: SchedulePoint[] }>;
  currentProfile?: "weekday" | "weekend";
  activePoint?: SchedulePoint | null;
  nextPoint?: SchedulePoint | null;
  zonePreviews?: Record<
    PodSide,
    { activePoint: SchedulePoint | null; nextPoint: SchedulePoint | null }
  >;
}

export interface PodLogEntry {
  id: number;
  at: string;
  action: string;
  side: string | null;
  level: number | null;
  source: string | null;
  ok: number;
  detail: string | null;
}

export interface ChecklistItem {
  id: number;
  name: string;
  sort_order: number;
  archived: number;
  completed?: boolean;
}

export interface ChecklistSummary {
  date: string;
  total: number;
  completed: number;
  rate: number;
  streak: number;
}

export interface ChecklistHistoryDay {
  date: string;
  completed: number;
  total: number;
  rate: number;
}

export interface ChecklistResponse {
  date: string;
  items: ChecklistItem[];
  summary: ChecklistSummary;
  catalog: ChecklistItem[];
  history?: ChecklistHistoryDay[];
}

export interface CorrelationRow {
  itemId: number;
  name: string;
  source?: "checklist" | "whoop-journal";
  daysOn: number;
  daysOff: number;
  recoveryDelta: number | null;
  hrvDelta: number | null;
  sleepMinDelta: number | null;
}

export interface ExperimentView {
  id: number;
  name: string;
  hypothesis: string | null;
  design: "alternating" | "block";
  checklistItemId: number | null;
  metric: "hrv" | "recovery" | "rhr" | "asleep_min";
  source: string;
  blockDays: number;
  targetDays: number;
  status: "active" | "completed" | "archived";
  startedAt: string;
  endedAt: string | null;
  todayCondition: "treatment" | "control";
  todayLogged: { date: string; condition: "treatment" | "control"; adhered: boolean } | null;
  analysis: {
    source: string;
    metric: string;
    treatmentN: number;
    controlN: number;
    treatmentMean: number | null;
    controlMean: number | null;
    delta: number | null;
    ci95HalfWidth: number | null;
    adherenceRate: number | null;
    verdict: "positive" | "negative" | "inconclusive";
    verdictReason: string;
  };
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
  efficiency?: number | null;
  skinTempC?: number | null;
  spo2?: number | null;
  respiratoryRate?: number | null;
  sleepNeedMin?: number | null;
  sleepDebtMin?: number | null;
  sleepConsistency?: number | null;
}

export interface PhysiologyStability {
  windowDays: number;
  latest: {
    date: string;
    recovery: number | null;
    hrv: number | null;
    rhr: number | null;
    asleepMin: number | null;
    skinTempC: number | null;
    spo2: number | null;
    respiratoryRate: number | null;
    sleepEfficiency: number | null;
    sleepDebtMin: number | null;
    sleepConsistency: number | null;
  } | null;
  baselines: {
    recoveryMean: number | null;
    hrvMean: number | null;
    hrvStd: number | null;
    rhrMean: number | null;
    rhrStd: number | null;
    asleepMinMean: number | null;
    skinTempMean: number | null;
    respRateMean: number | null;
    spo2Mean: number | null;
  };
  deltas: {
    recovery: number | null;
    hrv: number | null;
    rhr: number | null;
    asleepMin: number | null;
    skinTempC: number | null;
    respiratoryRate: number | null;
  };
  flags: {
    elevatedRhr: boolean;
    elevatedSkinTemp: boolean;
    elevatedRespRate: boolean;
    count: number;
    status: "stable" | "watch" | "elevated";
  };
  naps: {
    count: number;
    totalMin: number;
    recent: Array<{ onset: string; asleepMin: number | null }>;
  };
}

export interface SleepSummary {
  nights: number;
  avgRecovery: number | null;
  avgHrv: number | null;
  avgRhr: number | null;
  avgAsleepMin: number | null;
  avgDeepMin: number | null;
  avgRemMin: number | null;
  latest: TrendPoint | null;
}

export interface WorkoutPoint {
  start: string;
  activity: string | null;
  durationMin: number | null;
  strain: number | null;
  avgHr?: number | null;
}

export interface BiometricSourceInfo {
  source: string;
  nights: number;
  workouts: number;
  latestDate: string | null;
  experimental: boolean;
  experimentalMetrics: string[];
  supportsRecovery: boolean;
  supportsStrain: boolean;
}

export interface TrendsResponse {
  source?: string;
  sources?: BiometricSourceInfo[];
  trends: TrendPoint[];
  workouts: WorkoutPoint[];
  summary: SleepSummary;
  physiology?: PhysiologyStability;
}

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
    throw new Error((body as { error?: string }).error || `Request failed (${response.status})`);
  }
  return body as T;
}

export const api = {
  health: (signal?: AbortSignal) => request<HealthMeta>("/api/health", { signal }),
  login: (token: string) =>
    request<{ authenticated: boolean; authRequired: boolean }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ token }),
    }),
  logout: () => request<{ authenticated: boolean }>("/api/auth/logout", { method: "POST" }),
  doctor: (signal?: AbortSignal) => request<DoctorReport>("/api/system/doctor", { signal }),
  backupDb: () => request<BackupSummary>("/api/system/backup", { method: "POST" }),
  podStatus: (force = false, signal?: AbortSignal) =>
    request<PodStatus>(force ? "/api/pod/status?refresh=1" : "/api/pod/status", { signal }),
  podOn: (side: PodSide) =>
    request<PodStatus>("/api/pod/on", { method: "POST", body: JSON.stringify({ side }) }),
  podOff: (side: PodSide) =>
    request<PodStatus>("/api/pod/off", { method: "POST", body: JSON.stringify({ side }) }),
  podTemp: (level: number, side: PodSide) =>
    request<PodStatus>("/api/pod/temp", {
      method: "POST",
      body: JSON.stringify({ level: clampLevel(level), side }),
    }),
  podNudge: (delta: number) =>
    request<PodStatus>("/api/pod/nudge", {
      method: "POST",
      body: JSON.stringify({ delta }),
    }),
  podSide: (side: PodSide) =>
    request<ScheduleState>("/api/pod/side", { method: "POST", body: JSON.stringify({ side }) }),
  scheduleSide: (side: PodSide) =>
    request<ScheduleState>("/api/schedule/side", { method: "POST", body: JSON.stringify({ side }) }),
  scheduleMode: (mode: ScheduleMode) =>
    request<ScheduleState>("/api/schedule/mode", { method: "POST", body: JSON.stringify({ mode }) }),
  updateZone: (side: PodSide, patch: { enabled?: boolean; paused?: boolean }) =>
    request<ScheduleState>("/api/schedule/zone", {
      method: "POST",
      body: JSON.stringify({ side, ...patch }),
    }),
  podLogs: (limit = 30, signal?: AbortSignal) =>
    request<PodLogEntry[]>(`/api/pod/logs?limit=${limit}`, { signal }),
  warmup: (side?: PodSide) =>
    request<ScheduleSnapshot>("/api/pod/warmup", {
      method: "POST",
      body: JSON.stringify(side ? { side } : {}),
    }),
  schedule: (side?: PodSide, signal?: AbortSignal) =>
    request<ScheduleSnapshot>(side ? `/api/schedule?side=${side}` : "/api/schedule", { signal }),
  saveProfile: (profile: "weekday" | "weekend", points: SchedulePoint[], side?: PodSide) =>
    request<ScheduleSnapshot>(`/api/schedule/${profile}`, {
      method: "PUT",
      body: JSON.stringify(side ? { points, side } : { points }),
    }),
  pauseSchedule: (side?: PodSide) =>
    request<ScheduleState>("/api/schedule/pause", {
      method: "POST",
      body: JSON.stringify(side ? { side } : {}),
    }),
  resumeSchedule: (side?: PodSide) =>
    request<ScheduleState>("/api/schedule/resume", {
      method: "POST",
      body: JSON.stringify(side ? { side } : {}),
    }),
  setAway: (until: string | null, powerOff = true, side?: PodSide | "all") =>
    request<ScheduleState>("/api/schedule/away", {
      method: "POST",
      body: JSON.stringify({ until, powerOff, ...(side ? { side } : {}) }),
    }),
  clearAway: (side?: PodSide | "all") =>
    request<ScheduleState>(side ? `/api/schedule/away?side=${side}` : "/api/schedule/away", {
      method: "DELETE",
    }),
  alerts: (activeOnly = true, signal?: AbortSignal) =>
    request<PodAlert[]>(`/api/alerts?active=${activeOnly ? "1" : "0"}`, { signal }),
  ackAlert: (id: number) => request<PodAlert>(`/api/alerts/${id}/ack`, { method: "POST" }),
  ackAllAlerts: () => request<{ acknowledged: number }>("/api/alerts/ack-all", { method: "POST" }),
  autopilotConfig: (side?: PodSide, signal?: AbortSignal) =>
    request<AutopilotConfig>(
      side ? `/api/autopilot/config?side=${side}` : "/api/autopilot/config",
      { signal },
    ),
  saveAutopilotConfig: (
    side: PodSide,
    patch: Partial<Omit<AutopilotConfig, "side" | "updatedAt">>,
  ) =>
    request<AutopilotConfig>("/api/autopilot/config", {
      method: "PUT",
      body: JSON.stringify({ side, ...patch }),
    }),
  autopilotPreview: (side?: PodSide, signal?: AbortSignal) =>
    request<AutopilotPreview>(
      side ? `/api/autopilot/preview?side=${side}` : "/api/autopilot/preview",
      { signal },
    ),
  autopilotLogs: (limit = 15, signal?: AbortSignal) =>
    request<AutopilotLogEntry[]>(`/api/autopilot/logs?limit=${limit}`, { signal }),
  checklist: (date: string, includeArchived = false, signal?: AbortSignal) =>
    request<ChecklistResponse>(
      `/api/checklist?date=${encodeURIComponent(date)}${includeArchived ? "&archived=1" : ""}`,
      { signal },
    ),
  addItem: (name: string) =>
    request<ChecklistItem>("/api/checklist/items", {
      method: "POST",
      body: JSON.stringify({ name }),
    }),
  patchItem: (id: number, body: { name?: string; archived?: boolean }) =>
    request<ChecklistItem>(`/api/checklist/items/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  reorder: (ids: number[]) =>
    request<ChecklistItem[]>("/api/checklist/reorder", {
      method: "POST",
      body: JSON.stringify({ ids }),
    }),
  complete: (id: number, date: string, completed: boolean) =>
    request<ChecklistResponse>("/api/checklist/complete", {
      method: "POST",
      body: JSON.stringify({ id, date, completed }),
    }),
  correlations: (source?: string, signal?: AbortSignal) =>
    request<CorrelationRow[]>(
      source
        ? `/api/checklist/correlations?source=${encodeURIComponent(source)}`
        : "/api/checklist/correlations",
      { signal },
    ),
  experiments: (includeArchived = false, signal?: AbortSignal) =>
    request<ExperimentView[]>(
      `/api/experiments${includeArchived ? "?archived=1" : ""}`,
      { signal },
    ),
  createExperiment: (payload: {
    name: string;
    hypothesis?: string;
    design?: "alternating" | "block";
    metric?: "hrv" | "recovery" | "rhr" | "asleep_min";
    blockDays?: number;
    targetDays?: number;
  }) =>
    request<ExperimentView>("/api/experiments", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  logExperimentDay: (id: number, adhered: boolean, date?: string) =>
    request<ExperimentView>(`/api/experiments/${id}/day`, {
      method: "POST",
      body: JSON.stringify({ adhered, ...(date ? { date } : {}) }),
    }),
  deleteExperiment: (id: number) =>
    request<{ deleted: boolean }>(`/api/experiments/${id}`, { method: "DELETE" }),
  biometricSources: (signal?: AbortSignal) =>
    request<{ primary: string; sources: BiometricSourceInfo[] }>("/api/biometrics/sources", {
      signal,
    }),
  trends: (days = 90, signal?: AbortSignal, source?: string) =>
    request<TrendsResponse>(
      `/api/whoop/trends?days=${days}${source ? `&source=${encodeURIComponent(source)}` : ""}`,
      { signal },
    ),
  importWhoop: () => request<ImportResult>("/api/whoop/import", { method: "POST" }),
  importAppleHealth: (payload: unknown) =>
    request<{
      source: "apple_health";
      upserted: { physiological_cycles: number; sleeps: number; workouts: number };
      metricsSeen: string[];
    }>("/api/biometrics/import/apple-health", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  uploadWhoop: (payload: {
    files?: Array<{ name: string; content: string }>;
    zipBase64?: string;
  }) =>
    request<ImportResult>("/api/whoop/upload", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
};

export function clampLevel(level: number): number {
  if (!Number.isFinite(level)) return 0;
  return Math.max(-100, Math.min(100, Math.round(level)));
}

export function levelToF(level: number): string {
  return (82.5 + (clampLevel(level) / 100) * 27.5).toFixed(1);
}

export function formatLevel(level: number): string {
  const rounded = Math.round(level);
  return `${rounded > 0 ? "+" : ""}${rounded}`;
}

export function formatMinutes(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined || !Number.isFinite(minutes)) return "—";
  const rounded = Math.round(minutes);
  const hours = Math.floor(rounded / 60);
  const mins = rounded % 60;
  return hours > 0 ? `${hours}h ${String(mins).padStart(2, "0")}m` : `${mins}m`;
}

export function formatDelta(value: number | null, suffix = ""): string {
  if (value === null || Number.isNaN(value)) return "—";
  const rounded = Math.round(value * 10) / 10;
  return `${rounded > 0 ? "+" : ""}${rounded}${suffix}`;
}

export function isValidDate(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const [year, month, day] = date.split("-").map(Number);
  const utc = new Date(Date.UTC(year, month - 1, day));
  return (
    utc.getUTCFullYear() === year &&
    utc.getUTCMonth() === month - 1 &&
    utc.getUTCDate() === day
  );
}

export function todayLocal(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

export function shiftDate(date: string, days: number): string {
  const base = isValidDate(date) ? date : todayLocal();
  const [year, month, day] = base.split("-").map(Number);
  const utc = new Date(Date.UTC(year, month - 1, day + days));
  return utc.toISOString().slice(0, 10);
}
