import { listAlerts } from "./alerts.js";
import { evaluateAutopilot, listAutopilotLogs } from "./autopilot.js";
import { assertSide } from "./adapters/types.js";
import type { Runtime } from "./runtime.js";
import {
  addItem,
  getCorrelations,
  getDayChecklist,
  getSummary,
  listItems,
  setCompletion,
  todayLocal,
} from "./db/checklist.js";
import { listExperiments } from "./db/experiments.js";
import { resolveDefaultScheduleSide } from "./db/schedule.js";
import {
  getPhysiologyStability,
  getSleepSummary,
  getTrends,
} from "./db/whoop-query.js";
import { recentPodLogs } from "./log.js";

export interface McpTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export const MCP_TOOLS: McpTool[] = [
  {
    name: "get_pod_status",
    description: "Read current Pod power, side, and temperature.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "set_pod_temp",
    description: "Set Pod temperature level from -100 to 100.",
    inputSchema: {
      type: "object",
      properties: {
        level: { type: "number", description: "Target level from -100 to 100" },
        side: { type: "string", enum: ["left", "right", "solo"] },
      },
      required: ["level"],
    },
  },
  {
    name: "toggle_pod_power",
    description: "Turn the Pod on or off. Omit on to flip the current state.",
    inputSchema: {
      type: "object",
      properties: {
        on: { type: "boolean" },
        side: { type: "string", enum: ["left", "right", "solo"] },
      },
    },
  },
  {
    name: "toggle_schedule",
    description: "Pause or resume the overnight temperature curve. Omit paused to flip.",
    inputSchema: {
      type: "object",
      properties: {
        paused: { type: "boolean" },
        side: { type: "string", enum: ["left", "right", "solo"] },
      },
    },
  },
  {
    name: "get_sleep_summary",
    description: "Summarize recent sleep and recovery metrics from a single biometric source.",
    inputSchema: {
      type: "object",
      properties: {
        days: { type: "number" },
        source: { type: "string" },
      },
    },
  },
  {
    name: "get_whoop_trends",
    description: "Return biometric trend points for HRV, RHR, sleep, and strain (isolated per source).",
    inputSchema: {
      type: "object",
      properties: {
        days: { type: "number" },
        source: { type: "string" },
      },
    },
  },
  {
    name: "get_daily_checklist",
    description: "Read the daily checklist for a date (YYYY-MM-DD). Defaults to today.",
    inputSchema: {
      type: "object",
      properties: { date: { type: "string" } },
    },
  },
  {
    name: "set_checklist_item",
    description: "Mark a checklist item complete or incomplete for a date. Can also add an item by name.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "number" },
        name: { type: "string" },
        date: { type: "string" },
        completed: { type: "boolean" },
      },
    },
  },
  {
    name: "get_habit_correlations",
    description: "Return habit and journal correlations with sample-size confidence labels and active N=1 experiments.",
    inputSchema: {
      type: "object",
      properties: {
        source: { type: "string" },
      },
    },
  },
  {
    name: "get_recovery_anomalies",
    description: "Inspect 30-day physiology stability baselines, deltas, and elevated RHR/skin-temp/resp-rate flags.",
    inputSchema: {
      type: "object",
      properties: {
        days: { type: "number" },
        source: { type: "string" },
      },
    },
  },
  {
    name: "get_schedule_reliability",
    description: "Summarize recent scheduled stage verifications, failure count, active Pod alerts, and Autopilot logs.",
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "number" },
      },
    },
  },
  {
    name: "preview_autopilot_night",
    description: "Dry-run tonight's capped local Autopilot rules without touching the Pod, returning exact reasons and skipped stale guardrails.",
    inputSchema: {
      type: "object",
      properties: {
        side: { type: "string", enum: ["left", "right", "solo"] },
      },
    },
  },
];

export async function callMcpTool(
  runtime: Runtime,
  name: string,
  args: Record<string, unknown> = {},
  pod = runtime.pod,
): Promise<unknown> {
  switch (name) {
    case "get_pod_status":
      return pod.refreshStatus();
    case "set_pod_temp":
      return pod.setTemp(Number(args.level), optionalString(args.side), "mcp");
    case "toggle_pod_power": {
      const current = await pod.refreshStatus();
      const on = typeof args.on === "boolean" ? args.on : !current.powered;
      return pod.setPower(on, optionalString(args.side), "mcp");
    }
    case "toggle_schedule": {
      const side = optionalString(args.side);
      if (typeof args.paused === "boolean") {
        return pod.pauseSchedule(args.paused, "mcp", side);
      }
      return pod.toggleSchedule("mcp", side);
    }
    case "get_sleep_summary":
      return getSleepSummary(runtime.db, Number(args.days ?? 14), optionalString(args.source));
    case "get_whoop_trends":
      return getTrends(runtime.db, Number(args.days ?? 90), optionalString(args.source));
    case "get_daily_checklist": {
      const date = optionalString(args.date) ?? todayLocal();
      return {
        date,
        items: getDayChecklist(runtime.db, date),
        summary: getSummary(runtime.db, date),
      };
    }
    case "set_checklist_item": {
      const date = optionalString(args.date) ?? todayLocal();
      let id = typeof args.id === "number" ? args.id : Number(args.id);
      if (!Number.isFinite(id) && typeof args.name === "string") {
        const trimmed = args.name.trim();
        const existing = listItems(runtime.db).find(
          (item) => item.name.toLowerCase() === trimmed.toLowerCase(),
        );
        id = existing ? existing.id : addItem(runtime.db, trimmed).id;
      }
      if (!Number.isFinite(id)) {
        throw new Error("id or name is required");
      }
      const completed = args.completed !== false;
      setCompletion(runtime.db, id, date, completed);
      return {
        date,
        items: getDayChecklist(runtime.db, date),
        summary: getSummary(runtime.db, date),
      };
    }
    case "get_habit_correlations": {
      const rows = getCorrelations(runtime.db, optionalString(args.source)).map((row) => ({
        ...row,
        confidence:
          row.daysOn >= 10 && row.daysOff >= 10
            ? "strong"
            : row.daysOn >= 3 && row.daysOff >= 3
              ? "early-signal"
              : "low-sample",
      }));
      return {
        correlations: rows,
        experiments: listExperiments(runtime.db, false),
      };
    }
    case "get_recovery_anomalies":
      return getPhysiologyStability(
        runtime.db,
        Number(args.days ?? 30),
        optionalString(args.source),
      );
    case "get_schedule_reliability": {
      const limit = Math.max(1, Math.min(200, Math.round(Number(args.limit ?? 40))));
      const logs = recentPodLogs(runtime.db, limit);
      const stageLogs = logs.filter((l) => l.action === "schedule-temp");
      const verified = stageLogs.filter((l) => l.ok === 1).length;
      const failed = stageLogs.filter((l) => l.ok === 0).length;
      return {
        stageAttempts: stageLogs.length,
        verified,
        failed,
        reliabilityRate:
          stageLogs.length > 0 ? Math.round((verified / stageLogs.length) * 1000) / 1000 : null,
        activeAlerts: listAlerts(runtime.db, { activeOnly: true, limit: 10 }),
        recentAutopilotLogs: listAutopilotLogs(runtime.db, 10),
        recentStageLogs: stageLogs.slice(0, 15),
      };
    }
    case "preview_autopilot_night": {
      const rawSide = optionalString(args.side);
      const side = rawSide ? assertSide(rawSide) : resolveDefaultScheduleSide(runtime.db);
      return evaluateAutopilot(runtime.db, side);
    }
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}
