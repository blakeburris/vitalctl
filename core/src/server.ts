import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import cors from "cors";
import express, { type NextFunction, type Request, type Response } from "express";
import {
  extractWhoopCsvsFromZip,
  importWhoopDir,
  importWhoopFiles,
} from "./db/whoop-import.js";
import {
  importAppleHealthJson,
  importFreeSleepNight,
  type FreeSleepNightInput,
} from "./db/apple-health-import.js";
import {
  addItem,
  archiveItem,
  getChecklistHistory,
  getCorrelations,
  getDayChecklist,
  getSummary,
  listItems,
  renameItem,
  reorderItems,
  setCompletion,
  todayLocal,
} from "./db/checklist.js";
import {
  createExperiment,
  deleteExperiment,
  listExperiments,
  logExperimentDay,
  updateExperimentStatus,
  type ExperimentStatus,
} from "./db/experiments.js";
import {
  getPhysiologyStability,
  getSleepSummary,
  getTrends,
  getWorkouts,
  listBiometricSources,
  resolveBiometricSource,
} from "./db/whoop-query.js";
import { attachMcpHttp } from "./mcp.js";
import {
  evaluateAutopilot,
  getAutopilotConfig,
  listAutopilotLogs,
  updateAutopilotConfig,
} from "./autopilot.js";
import { assertSide } from "./adapters/types.js";
import { PodService } from "./pod-service.js";
import type { Runtime } from "./runtime.js";
import { resolveDefaultScheduleSide, type ProfileId } from "./db/schedule.js";
import {
  createDatabaseBackup,
  exportAllData,
  listDatabaseBackups,
  runDoctor,
} from "./system.js";

export class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

export interface StartedServer {
  app: express.Express;
  server: http.Server;
  pod: PodService;
  close: () => Promise<void>;
}

function isAllowedOrigin(
  origin: string | undefined,
  reqHost: string | undefined,
  extraOrigins: string[],
): boolean {
  if (!origin) return true;
  if (extraOrigins.includes(origin)) return true;
  try {
    const parsed = new URL(origin);
    if (reqHost && parsed.host === reqHost) return true;
    return (
      parsed.hostname === "localhost" ||
      parsed.hostname === "127.0.0.1" ||
      parsed.hostname === "[::1]" ||
      parsed.hostname === "::1"
    );
  } catch {
    return false;
  }
}

function parsePositiveInt(raw: unknown, name: string): number {
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) {
    throw new HttpError(400, `${name} must be a positive integer`);
  }
  return value;
}

function parseDaysParam(raw: unknown, fallback: number): number {
  if (raw === undefined || raw === "") return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0 || value > 3650) {
    throw new HttpError(400, "days must be an integer between 0 and 3650");
  }
  return value;
}

function timingSafeMatch(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function extractCookieToken(cookieHeader: string | undefined): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const [rawKey, ...rest] = part.split("=");
    if (rawKey?.trim() === "vitalctl_token") {
      try {
        return decodeURIComponent(rest.join("=").trim());
      } catch {
        return rest.join("=").trim();
      }
    }
  }
  return null;
}

function extractRequestToken(req: Request): string | null {
  const auth = req.headers.authorization;
  if (typeof auth === "string" && auth.startsWith("Bearer ")) {
    const token = auth.slice(7).trim();
    if (token) return token;
  }
  const headerToken = req.headers["x-vitalctl-token"];
  if (typeof headerToken === "string" && headerToken.trim()) {
    return headerToken.trim();
  }
  return extractCookieToken(req.headers.cookie);
}

function isRequestAuthenticated(req: Request, expectedToken: string | null): boolean {
  if (!expectedToken) return true;
  const provided = extractRequestToken(req);
  if (!provided) return false;
  return timingSafeMatch(provided, expectedToken);
}

export function createApp(runtime: Runtime): { app: express.Express; pod: PodService } {
  const app = express();
  const pod = runtime.pod;

  app.use(
    cors((req, callback) => {
      const allowed = isAllowedOrigin(
        req.headers.origin,
        req.headers.host,
        runtime.config.corsOrigins,
      );
      callback(null, { origin: allowed });
    }),
  );

  // Reject cross-origin state mutations from untrusted web origins (defense against CSRF).
  app.use((req, res, next) => {
    if (
      req.headers.origin &&
      !["GET", "HEAD", "OPTIONS"].includes(req.method) &&
      !isAllowedOrigin(req.headers.origin, req.headers.host, runtime.config.corsOrigins)
    ) {
      res.status(403).json({ error: "Cross-origin request denied" });
      return;
    }
    next();
  });

  app.use((req, res, next) => {
    if (
      req.path === "/api/whoop/upload" ||
      req.path === "/api/biometrics/import/apple-health"
    ) {
      next();
      return;
    }
    express.json({ limit: "1mb" })(req, res, next);
  });

  app.get("/api/health", (req, res) => {
    const authRequired = Boolean(runtime.config.authToken);
    res.json({
      ok: true,
      demo: runtime.config.demo,
      adapter: runtime.adapter.name,
      authRequired,
      authenticated: isRequestAuthenticated(req, runtime.config.authToken),
    });
  });

  app.post("/api/auth/login", (req, res) => {
    const expected = runtime.config.authToken;
    if (!expected) {
      res.json({ authenticated: true, authRequired: false });
      return;
    }
    const provided = typeof req.body?.token === "string" ? req.body.token.trim() : "";
    if (!provided || !timingSafeMatch(provided, expected)) {
      res.status(401).json({ error: "Invalid token" });
      return;
    }
    res.setHeader(
      "Set-Cookie",
      `vitalctl_token=${encodeURIComponent(provided)}; HttpOnly; SameSite=Strict; Path=/`,
    );
    res.json({ authenticated: true, authRequired: true });
  });

  app.post("/api/auth/logout", (_req, res) => {
    res.setHeader(
      "Set-Cookie",
      "vitalctl_token=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0",
    );
    res.json({ authenticated: false });
  });

  // Require auth token on all /api/* and /mcp* routes when VITALCTL_AUTH_TOKEN is configured,
  // including requests with no Origin header (LAN clients, curl, etc.).
  app.use((req, res, next) => {
    if (!runtime.config.authToken) {
      next();
      return;
    }
    const isProtected =
      req.path.startsWith("/api/") || req.path === "/mcp" || req.path.startsWith("/mcp/");
    if (!isProtected) {
      next();
      return;
    }
    if (
      req.path === "/api/health" ||
      req.path === "/api/auth/login" ||
      req.path === "/api/auth/logout"
    ) {
      next();
      return;
    }
    if (!isRequestAuthenticated(req, runtime.config.authToken)) {
      res.status(401).json({ error: "Authentication required" });
      return;
    }
    next();
  });

  app.get("/api/system/doctor", async (_req, res, next) => {
    try {
      res.json(await runDoctor(runtime));
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/system/backups", (_req, res, next) => {
    try {
      res.json(listDatabaseBackups(runtime.db));
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/system/backup", (_req, res, next) => {
    try {
      res.json(createDatabaseBackup(runtime.db));
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/system/export", (_req, res, next) => {
    try {
      const bundle = exportAllData(runtime.db);
      const stamp = new Date().toISOString().slice(0, 10);
      res.setHeader("Content-Disposition", `attachment; filename="vitalctl-export-${stamp}.json"`);
      res.json(bundle);
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/pod/status", async (req, res, next) => {
    try {
      const force = req.query.refresh === "1" || req.query.refresh === "true";
      const side = typeof req.query.side === "string" && req.query.side ? req.query.side : undefined;
      res.json(await pod.getStatus(force, side));
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/pod/on", async (req, res, next) => {
    try {
      res.json(await pod.setPower(true, req.body?.side, "api"));
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/pod/off", async (req, res, next) => {
    try {
      res.json(await pod.setPower(false, req.body?.side, "api"));
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/pod/temp", async (req, res, next) => {
    try {
      res.json(await pod.setTemp(Number(req.body?.level), req.body?.side, "api"));
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/pod/nudge", async (req, res, next) => {
    try {
      const side = typeof req.body?.side === "string" && req.body.side ? req.body.side : undefined;
      res.json(await pod.nudge(Number(req.body?.delta ?? 0), "api", side));
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/pod/side", (req, res, next) => {
    try {
      res.json(pod.setSide(String(req.body?.side ?? "solo")));
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/schedule/side", (req, res, next) => {
    try {
      res.json(pod.setScheduledSide(String(req.body?.side ?? "solo"), "api"));
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/schedule/mode", (req, res, next) => {
    try {
      res.json(pod.setMode(String(req.body?.mode ?? "solo"), "api"));
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/schedule/zone", (req, res, next) => {
    try {
      const side = String(req.body?.side ?? "");
      if (!side) throw new HttpError(400, "side is required");
      res.json(
        pod.updateZone(
          side,
          {
            enabled: typeof req.body?.enabled === "boolean" ? req.body.enabled : undefined,
            paused: typeof req.body?.paused === "boolean" ? req.body.paused : undefined,
          },
          "api",
        ),
      );
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/pod/warmup", (req, res, next) => {
    try {
      const side =
        typeof req.body?.side === "string" && req.body.side
          ? req.body.side
          : typeof req.query.side === "string" && req.query.side
            ? req.query.side
            : undefined;
      res.json(pod.winterWarmup(side));
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/pod/logs", (req, res, next) => {
    try {
      const limit = req.query.limit !== undefined ? Number(req.query.limit) : 50;
      res.json(pod.logs(limit));
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/schedule", (req, res, next) => {
    try {
      const side = typeof req.query.side === "string" && req.query.side ? req.query.side : undefined;
      res.json(pod.getSchedule(side));
    } catch (error) {
      next(error);
    }
  });

  app.put("/api/schedule/:profile", (req, res, next) => {
    try {
      const profile = req.params.profile as ProfileId;
      if (profile !== "weekday" && profile !== "weekend") {
        throw new HttpError(400, "Profile must be weekday or weekend");
      }
      if (!Array.isArray(req.body?.points)) {
        throw new HttpError(400, "points must be an array");
      }
      const side =
        typeof req.body?.side === "string" && req.body.side
          ? req.body.side
          : typeof req.query.side === "string" && req.query.side
            ? req.query.side
            : undefined;
      res.json(pod.updateProfile(profile, req.body.points, side));
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/schedule/pause", (req, res, next) => {
    try {
      const side =
        typeof req.body?.side === "string" && req.body.side
          ? req.body.side
          : typeof req.query.side === "string" && req.query.side
            ? req.query.side
            : undefined;
      res.json(pod.pauseSchedule(true, "api", side));
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/schedule/resume", (req, res, next) => {
    try {
      const side =
        typeof req.body?.side === "string" && req.body.side
          ? req.body.side
          : typeof req.query.side === "string" && req.query.side
            ? req.query.side
            : undefined;
      res.json(pod.pauseSchedule(false, "api", side));
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/schedule/toggle", (req, res, next) => {
    try {
      const side =
        typeof req.body?.side === "string" && req.body.side
          ? req.body.side
          : typeof req.query.side === "string" && req.query.side
            ? req.query.side
            : undefined;
      res.json(pod.toggleSchedule("api", side));
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/schedule/away", async (req, res, next) => {
    try {
      const rawUntil = req.body?.until;
      const until =
        rawUntil === null || rawUntil === undefined || rawUntil === ""
          ? null
          : String(rawUntil);
      const powerOff = req.body?.powerOff !== false;
      const rawSide = req.body?.side ?? req.query.side;
      const side =
        rawSide === "all" || rawSide === "left" || rawSide === "right" || rawSide === "solo"
          ? rawSide
          : undefined;
      res.json(await pod.setAway(until, { powerOff, source: "api", side }));
    } catch (error) {
      next(error);
    }
  });

  app.delete("/api/schedule/away", async (req, res, next) => {
    try {
      const rawSide = req.body?.side ?? req.query.side;
      const side =
        rawSide === "all" || rawSide === "left" || rawSide === "right" || rawSide === "solo"
          ? rawSide
          : undefined;
      res.json(await pod.setAway(null, { powerOff: false, source: "api", side }));
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/alerts", (req, res, next) => {
    try {
      const activeOnly = req.query.active === "1" || req.query.active === "true";
      const limit = req.query.limit !== undefined ? Number(req.query.limit) : 30;
      res.json(pod.alerts(activeOnly, limit));
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/alerts/ack-all", (_req, res, next) => {
    try {
      res.json({ acknowledged: pod.ackAllAlerts() });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/alerts/:id/ack", (req, res, next) => {
    try {
      const id = parsePositiveInt(req.params.id, "alert id");
      const alert = pod.ackAlert(id);
      if (!alert) {
        throw new HttpError(404, "Alert not found");
      }
      res.json(alert);
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/autopilot/config", (req, res, next) => {
    try {
      const rawSide = typeof req.query.side === "string" ? req.query.side : undefined;
      const side = rawSide ? assertSide(rawSide) : resolveDefaultScheduleSide(runtime.db);
      res.json(getAutopilotConfig(runtime.db, side));
    } catch (error) {
      next(error);
    }
  });

  app.put("/api/autopilot/config", (req, res, next) => {
    try {
      const rawSide =
        typeof req.body?.side === "string" && req.body.side
          ? req.body.side
          : typeof req.query.side === "string" && req.query.side
            ? req.query.side
            : undefined;
      const side = rawSide ? assertSide(rawSide) : resolveDefaultScheduleSide(runtime.db);
      res.json(updateAutopilotConfig(runtime.db, side, req.body ?? {}));
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/autopilot/preview", (req, res, next) => {
    try {
      const rawSide = typeof req.query.side === "string" ? req.query.side : undefined;
      const side = rawSide ? assertSide(rawSide) : resolveDefaultScheduleSide(runtime.db);
      res.json(evaluateAutopilot(runtime.db, side));
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/autopilot/logs", (req, res, next) => {
    try {
      const limit = req.query.limit !== undefined ? Number(req.query.limit) : 30;
      res.json(listAutopilotLogs(runtime.db, limit));
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/checklist", (req, res, next) => {
    try {
      const date = String(req.query.date || todayLocal());
      res.json({
        date,
        items: getDayChecklist(runtime.db, date),
        summary: getSummary(runtime.db, date),
        catalog: listItems(runtime.db, req.query.archived === "1"),
        history: getChecklistHistory(runtime.db, todayLocal(), 30),
      });
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/checklist/history", (req, res, next) => {
    try {
      const days = parseDaysParam(req.query.days, 30);
      const endDate = String(req.query.endDate || todayLocal());
      res.json(getChecklistHistory(runtime.db, endDate, days || 30));
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/checklist/items", (req, res, next) => {
    try {
      const created = addItem(runtime.db, String(req.body?.name ?? ""));
      pod.syncStatusFile();
      res.json(created);
    } catch (error) {
      next(error);
    }
  });

  app.patch("/api/checklist/items/:id", (req, res, next) => {
    try {
      const id = parsePositiveInt(req.params.id, "id");
      const hasName = typeof req.body?.name === "string";
      const hasArchived = typeof req.body?.archived === "boolean";
      if (!hasName && !hasArchived) {
        throw new HttpError(400, "At least one of name or archived must be provided");
      }
      if (hasName) {
        renameItem(runtime.db, id, req.body.name);
      }
      if (hasArchived) {
        archiveItem(runtime.db, id, req.body.archived);
      }
      const updated = listItems(runtime.db, true).find((item) => item.id === id);
      if (!updated) {
        throw new HttpError(404, "Checklist item not found");
      }
      pod.syncStatusFile();
      res.json(updated);
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/checklist/reorder", (req, res, next) => {
    try {
      if (!Array.isArray(req.body?.ids)) {
        throw new HttpError(400, "ids must be an array");
      }
      const ids = req.body.ids.map((raw: unknown) => parsePositiveInt(raw, "id"));
      res.json(reorderItems(runtime.db, ids));
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/checklist/complete", (req, res, next) => {
    try {
      const id = parsePositiveInt(req.body?.id, "id");
      const date = String(req.body?.date || todayLocal());
      setCompletion(runtime.db, id, date, Boolean(req.body?.completed));
      pod.syncStatusFile();
      res.json({
        date,
        items: getDayChecklist(runtime.db, date),
        summary: getSummary(runtime.db, date),
        history: getChecklistHistory(runtime.db, todayLocal(), 30),
      });
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/checklist/correlations", (req, res, next) => {
    try {
      const source =
        typeof req.query.source === "string" && req.query.source.trim()
          ? req.query.source.trim()
          : undefined;
      res.json(getCorrelations(runtime.db, source));
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/experiments", (req, res, next) => {
    try {
      const includeArchived = req.query.archived === "1" || req.query.archived === "true";
      res.json(listExperiments(runtime.db, includeArchived));
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/experiments", (req, res, next) => {
    try {
      res.json(createExperiment(runtime.db, req.body ?? {}));
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/experiments/:id/day", (req, res, next) => {
    try {
      const id = parsePositiveInt(req.params.id, "experiment id");
      res.json(
        logExperimentDay(runtime.db, id, {
          date: typeof req.body?.date === "string" ? req.body.date : undefined,
          adhered: req.body?.adhered !== false,
          condition: req.body?.condition,
          notes: req.body?.notes,
        }),
      );
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/experiments/:id/status", (req, res, next) => {
    try {
      const id = parsePositiveInt(req.params.id, "experiment id");
      const status = String(req.body?.status ?? "") as ExperimentStatus;
      res.json(updateExperimentStatus(runtime.db, id, status));
    } catch (error) {
      next(error);
    }
  });

  app.delete("/api/experiments/:id", (req, res, next) => {
    try {
      const id = parsePositiveInt(req.params.id, "experiment id");
      const removed = deleteExperiment(runtime.db, id);
      if (!removed) throw new HttpError(404, "Experiment not found");
      res.json({ deleted: true });
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/biometrics/sources", (_req, res, next) => {
    try {
      const sources = listBiometricSources(runtime.db);
      res.json({
        primary: resolveBiometricSource(runtime.db),
        sources,
      });
    } catch (error) {
      next(error);
    }
  });

  app.post(
    "/api/biometrics/import/apple-health",
    express.json({ limit: "20mb" }),
    (req, res, next) => {
      try {
        const result = importAppleHealthJson(runtime.db, req.body);
        pod.syncStatusFile();
        res.json(result);
      } catch (error) {
        next(error);
      }
    },
  );

  app.post("/api/biometrics/import/freesleep", (req, res, next) => {
    try {
      const result = importFreeSleepNight(runtime.db, req.body as FreeSleepNightInput);
      res.json({ ...result, source: "freesleep", experimental: true });
    } catch (error) {
      next(error);
    }
  });

  app.get(["/api/whoop/trends", "/api/biometrics/trends"], (req, res, next) => {
    try {
      const days = parseDaysParam(req.query.days, 90);
      const requestedSource =
        typeof req.query.source === "string" && req.query.source.trim()
          ? req.query.source.trim()
          : undefined;
      const source = resolveBiometricSource(runtime.db, requestedSource);
      res.json({
        source,
        sources: listBiometricSources(runtime.db),
        trends: getTrends(runtime.db, days, source),
        workouts: getWorkouts(runtime.db, days, source),
        summary: getSleepSummary(runtime.db, days === 0 ? 30 : Math.min(days, 30), source),
        physiology: getPhysiologyStability(runtime.db, 30, source),
      });
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/whoop/sleep", (req, res, next) => {
    try {
      const days = parseDaysParam(req.query.days, 14);
      const source =
        typeof req.query.source === "string" && req.query.source.trim()
          ? req.query.source.trim()
          : undefined;
      res.json(getSleepSummary(runtime.db, days, source));
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/whoop/import", (_req, res, next) => {
    try {
      const result = importWhoopDir(runtime.db, runtime.config.whoopDir);
      pod.syncStatusFile();
      res.json(result);
    } catch (error) {
      next(error);
    }
  });

  app.post(
    "/api/whoop/upload",
    express.json({ limit: "20mb" }),
    (req, res, next) => {
      try {
        const inputs: Array<{ name: string; content: string }> = [];
        if (typeof req.body?.zipBase64 === "string" && req.body.zipBase64.trim()) {
          const zipBuf = Buffer.from(req.body.zipBase64, "base64");
          inputs.push(...extractWhoopCsvsFromZip(zipBuf));
        }
        if (Array.isArray(req.body?.files)) {
          for (const file of req.body.files) {
            if (file && typeof file.name === "string" && typeof file.content === "string") {
              inputs.push({ name: file.name, content: file.content });
            }
          }
        }
        if (inputs.length === 0) {
          throw new HttpError(
            400,
            "Provide WHOOP CSV files (physiological_cycles.csv, sleeps.csv, workouts.csv, journal_entries.csv) or a WHOOP export ZIP",
          );
        }
        const result = importWhoopFiles(runtime.db, inputs, "browser-upload");
        if (result.files.length === 0) {
          throw new HttpError(
            400,
            "No recognized WHOOP CSV filenames found in upload",
          );
        }
        pod.syncStatusFile();
        res.json(result);
      } catch (error) {
        next(error);
      }
    },
  );

  app.get("/api/status", async (_req, res, next) => {
    try {
      const status = await pod.getStatus(false);
      res.json(pod.snapshotStatus(status));
    } catch (error) {
      next(error);
    }
  });

  if (runtime.config.mcpHttp) {
    const mcp = attachMcpHttp(runtime, pod);
    app.all("/mcp", (req, res, next) => {
      Promise.resolve(mcp(req, res)).catch(next);
    });
    app.get("/mcp/sse", (req, res, next) => {
      Promise.resolve(mcp(req, res)).catch(next);
    });
  }

  const portalBase = "/vitalctl";
  app.get(["/", "/mattress", "/mattress/"], (_req, res) => {
    res.redirect(302, portalBase);
  });
  app.get(["/checklist", "/checklist/"], (_req, res) => {
    res.redirect(302, `${portalBase}/checklist`);
  });
  app.get(["/biometrics", "/biometrics/"], (_req, res) => {
    res.redirect(302, `${portalBase}/biometrics`);
  });

  const webDist = path.resolve(runtime.config.webDist);
  const sendPortal = (_req: Request, res: Response) => {
    res.sendFile(path.join(webDist, "index.html"));
  };

  if (fs.existsSync(webDist)) {
    app.use(portalBase, express.static(webDist, { index: false, redirect: false }));
    app.get([portalBase, `${portalBase}/`], sendPortal);
    app.get(`${portalBase}/*`, (req, res, next) => {
      if (req.path.startsWith("/api") || req.path.startsWith("/mcp")) {
        next();
        return;
      }
      // Missing static assets should 404 rather than serving index.html.
      const base = path.basename(req.path);
      if (base.includes(".")) {
        res.status(404).json({ error: "Asset not found" });
        return;
      }
      sendPortal(req, res);
    });
  } else {
    app.get([portalBase, `${portalBase}/`, `${portalBase}/*`], (_req, res) => {
      res
        .status(200)
        .type("text")
        .send("vitalctl daemon is running. Build web/ to serve the dashboard.");
    });
  }

  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (res.headersSent) return;
    if (error instanceof HttpError) {
      res.status(error.status).json({ error: error.message });
      return;
    }
    const message = error instanceof Error ? error.message : String(error);
    if (/not found/i.test(message)) {
      res.status(404).json({ error: message });
      return;
    }
    if (
      /must be|is required|invalid/i.test(message) ||
      (error instanceof SyntaxError && "status" in error)
    ) {
      res.status(400).json({ error: message });
      return;
    }
    res.status(500).json({ error: message });
  });

  return { app, pod };
}

export async function startServer(runtime: Runtime): Promise<StartedServer> {
  const { app, pod } = createApp(runtime);
  const server = http.createServer(app);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(runtime.config.port, runtime.config.host, () => {
      server.off("error", reject);
      resolve();
    });
  });
  runtime.scheduler.start();
  await pod.refreshStatus().catch(() => undefined);
  const statusTimer = setInterval(() => {
    void pod.refreshStatus().catch(() => undefined);
  }, 30000);
  statusTimer.unref?.();

  return {
    app,
    server,
    pod,
    close: async () => {
      clearInterval(statusTimer);
      runtime.scheduler.stop();
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    },
  };
}
