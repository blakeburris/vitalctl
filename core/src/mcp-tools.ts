import type { Runtime } from "./runtime.js";
import { PodService } from "./pod-service.js";
import {
  addItem,
  getDayChecklist,
  getSummary,
  listItems,
  setCompletion,
  todayLocal,
} from "./db/checklist.js";
import { getSleepSummary, getTrends } from "./db/whoop-query.js";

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
      properties: { paused: { type: "boolean" } },
    },
  },
  {
    name: "get_sleep_summary",
    description: "Summarize recent WHOOP sleep and recovery metrics.",
    inputSchema: {
      type: "object",
      properties: { days: { type: "number" } },
    },
  },
  {
    name: "get_whoop_trends",
    description: "Return WHOOP trend points for HRV, RHR, sleep, and strain.",
    inputSchema: {
      type: "object",
      properties: { days: { type: "number" } },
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
];

export async function callMcpTool(
  runtime: Runtime,
  name: string,
  args: Record<string, unknown> = {},
  pod = new PodService(runtime),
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
      if (typeof args.paused === "boolean") {
        return pod.pauseSchedule(args.paused, "mcp");
      }
      return pod.toggleSchedule("mcp");
    }
    case "get_sleep_summary":
      return getSleepSummary(runtime.db, Number(args.days ?? 14));
    case "get_whoop_trends":
      return getTrends(runtime.db, Number(args.days ?? 90));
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
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}
