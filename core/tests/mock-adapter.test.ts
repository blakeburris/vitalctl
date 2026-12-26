import { describe, expect, it } from "vitest";
import { EightctlAdapter } from "../src/adapters/eightctl.js";
import { MockPodAdapter } from "../src/adapters/mock.js";

describe("mock Pod adapter", () => {
  it("powers on, sets temperature, and reports status", async () => {
    const adapter = new MockPodAdapter();
    await adapter.powerOn("solo");
    const heated = await adapter.setTemp(-20, "solo");
    expect(heated.powered).toBe(true);
    expect(heated.level).toBe(-20);
    const off = await adapter.powerOff("left");
    expect(off.sides.left?.powered).toBe(false);
  });
});

describe("eightctl adapter", () => {
  it("retries rate-limited commands with backoff", async () => {
    let calls = 0;
    const adapter = new EightctlAdapter({
      maxRetries: 2,
      runner: async (_bin, args) => {
        calls += 1;
        if (args[0] === "status") {
          return {
            code: 0,
            stdout: JSON.stringify([{ side: "solo", mode: "on", level: -10 }]),
            stderr: "",
          };
        }
        if (calls < 2) {
          return { code: 1, stdout: "", stderr: "rate limit exceeded" };
        }
        return { code: 0, stdout: "ok", stderr: "" };
      },
    });
    const status = await adapter.setTemp(-10, "solo");
    expect(status.level).toBe(-10);
    expect(calls).toBeGreaterThan(1);
  });
});
