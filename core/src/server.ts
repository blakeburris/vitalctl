import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import cors from "cors";
import express, { type NextFunction, type Request, type Response } from "express";
import { importWhoopDir } from "./db/whoop-import.js";
import {
  addItem,
  archiveItem,
  getCorrelations,
  getDayChecklist,
  getSummary,
  listItems,
  renameItem,
  reorderItems,
  setCompletion,
  todayLocal,
} from "./db/checklist.js";
import { getSleepSummary, getTrends, getWorkouts } from "./db/whoop-query.js";
import { attachMcpHttp } from "./mcp.js";
import { PodService } from "./pod-service.js";
import type { Runtime } from "./runtime.js";
import type { ProfileId } from "./db/schedule.js";

export interface StartedServer {
  app: express.Express;
  server: http.Server;
  pod: PodService;
  close: () => Promise<void>;
}

export function createApp(runtime: Runtime): { app: express.Express; pod: PodService } {
  const app = express();
  const pod = new PodService(runtime);

  app.use(cors());
  app.use(express.json({ limit: "1mb" }));

  app.get("/api/health", (_req, res) => {
    res.json({
      ok: true,
      demo: runtime.config.demo,
      adapter: runtime.adapter.name,
    });
  });

  app.get("/api/pod/status", async (_req, res, next) => {
    try {
      res.json(await pod.refreshStatus());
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
      res.json(await pod.nudge(Number(req.body?.delta ?? 0), "api"));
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

  app.post("/api/pod/warmup", (_req, res) => {
    res.json(pod.winterWarmup());
  });

  app.get("/api/pod/logs", (_req, res) => {
    res.json(pod.logs());
  });

  app.get("/api/schedule", (_req, res) => {
    res.json(pod.getSchedule());
  });

  app.put("/api/schedule/:profile", (req, res, next) => {
    try {
      const profile = req.params.profile as ProfileId;
      if (profile !== "weekday" && profile !== "weekend") {
        throw new Error("Profile must be weekday or weekend");
      }
      res.json(pod.updateProfile(profile, req.body?.points ?? []));
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/schedule/pause", (_req, res) => {
    res.json(pod.pauseSchedule(true));
  });

  app.post("/api/schedule/resume", (_req, res) => {
    res.json(pod.pauseSchedule(false));
  });

  app.post("/api/schedule/toggle", (_req, res) => {
    res.json(pod.toggleSchedule());
  });

  app.get("/api/checklist", (req, res, next) => {
    try {
      const date = String(req.query.date || todayLocal());
      res.json({
        date,
        items: getDayChecklist(runtime.db, date),
        summary: getSummary(runtime.db, date),
        catalog: listItems(runtime.db, req.query.archived === "1"),
      });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/checklist/items", (req, res, next) => {
    try {
      res.json(addItem(runtime.db, String(req.body?.name ?? "")));
    } catch (error) {
      next(error);
    }
  });

  app.patch("/api/checklist/items/:id", (req, res, next) => {
    try {
      const id = Number(req.params.id);
      if (typeof req.body?.name === "string") {
        renameItem(runtime.db, id, req.body.name);
      }
      if (typeof req.body?.archived === "boolean") {
        archiveItem(runtime.db, id, req.body.archived);
      }
      res.json(listItems(runtime.db, true).find((item) => item.id === id));
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/checklist/reorder", (req, res, next) => {
    try {
      res.json(reorderItems(runtime.db, req.body?.ids ?? []));
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/checklist/complete", (req, res, next) => {
    try {
      const date = String(req.body?.date || todayLocal());
      setCompletion(runtime.db, Number(req.body?.id), date, Boolean(req.body?.completed));
      res.json({
        date,
        items: getDayChecklist(runtime.db, date),
        summary: getSummary(runtime.db, date),
      });
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/checklist/correlations", (_req, res) => {
    res.json(getCorrelations(runtime.db));
  });

  app.get("/api/whoop/trends", (req, res) => {
    const days = Number(req.query.days ?? 90);
    res.json({
      trends: getTrends(runtime.db, days),
      workouts: getWorkouts(runtime.db, days),
      summary: getSleepSummary(runtime.db, Math.min(days, 30)),
    });
  });

  app.get("/api/whoop/sleep", (req, res) => {
    res.json(getSleepSummary(runtime.db, Number(req.query.days ?? 14)));
  });

  app.post("/api/whoop/import", (_req, res) => {
    res.json(importWhoopDir(runtime.db, runtime.config.whoopDir));
  });

  app.get("/api/status", async (_req, res) => {
    const status = await pod.refreshStatus();
    res.json(pod.snapshotStatus(status));
  });

  if (runtime.config.mcpHttp) {
    const mcp = attachMcpHttp(runtime);
    app.all("/mcp", (req, res) => {
      void mcp(req, res);
    });
    app.get("/mcp/sse", (req, res) => {
      void mcp(req, res);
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

  const webDist = runtime.config.webDist;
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
      const relative = req.path.slice(portalBase.length);
      const filePath = path.join(webDist, relative);
      if (relative && fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
        res.sendFile(filePath);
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
    const message = error instanceof Error ? error.message : String(error);
    res.status(400).json({ error: message });
  });

  return { app, pod };
}

export async function startServer(runtime: Runtime): Promise<StartedServer> {
  const { app, pod } = createApp(runtime);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => {
    server.listen(runtime.config.port, runtime.config.host, () => resolve());
  });
  runtime.scheduler.start();
  await pod.refreshStatus();
  const statusTimer = setInterval(() => {
    void pod.refreshStatus();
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
