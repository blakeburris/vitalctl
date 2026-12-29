import { describe, expect, it } from "vitest";
import { handleMcpRpc } from "../src/mcp.js";
import { callMcpTool, MCP_TOOLS } from "../src/mcp-tools.js";
import { openTestDb, testConfig, testRuntime } from "./helpers.js";

describe("MCP tool handlers", () => {
  it("lists the required tools", () => {
    expect(MCP_TOOLS.map((tool) => tool.name)).toEqual([
      "get_pod_status",
      "set_pod_temp",
      "toggle_pod_power",
      "toggle_schedule",
      "get_sleep_summary",
      "get_whoop_trends",
      "get_daily_checklist",
      "set_checklist_item",
      "get_habit_correlations",
      "get_recovery_anomalies",
      "get_schedule_reliability",
      "preview_autopilot_night",
    ]);
  });

  it("sets temperature and checklist items through tool handlers", async () => {
    const { db, dir } = openTestDb();
    const runtime = testRuntime(db, testConfig(dir));
    const status = (await callMcpTool(runtime, "set_pod_temp", {
      level: -18,
      side: "solo",
    })) as { level: number };
    expect(status.level).toBe(-18);

    const checklist = (await callMcpTool(runtime, "get_daily_checklist", {
      date: "2026-12-02",
    })) as { items: Array<{ id: number }> };
    await callMcpTool(runtime, "set_checklist_item", {
      id: checklist.items[0].id,
      date: "2026-12-02",
      completed: true,
    });
    const updated = (await callMcpTool(runtime, "get_daily_checklist", {
      date: "2026-12-02",
    })) as { items: Array<{ completed: boolean }> };
    expect(updated.items[0].completed).toBe(true);

    // Calling by existing item name must not create duplicates.
    const countBefore = updated.items.length;
    await callMcpTool(runtime, "set_checklist_item", {
      name: "magnesium",
      date: "2026-12-02",
      completed: false,
    });
    const afterByName = (await callMcpTool(runtime, "get_daily_checklist", {
      date: "2026-12-02",
    })) as { items: Array<{ name: string; completed: boolean }> };
    expect(afterByName.items.length).toBe(countBefore);
    expect(afterByName.items[0].completed).toBe(false);
    db.close();
  });

  it("handles JSON-RPC tools/list and tools/call", async () => {
    const { db, dir } = openTestDb();
    const runtime = testRuntime(db, testConfig(dir));
    const listed = await handleMcpRpc(runtime, {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/list",
    });
    expect((listed?.result as { tools: unknown[] }).tools.length).toBe(12);

    const called = await handleMcpRpc(runtime, {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "toggle_pod_power", arguments: { on: true, side: "solo" } },
    });
    const text = (called?.result as { content: Array<{ text: string }> }).content[0].text;
    expect(JSON.parse(text).powered).toBe(true);
    db.close();
  });
});
