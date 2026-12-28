import { describe, expect, it } from "vitest";
import { EightctlAdapter, sanitizeCliError } from "../src/adapters/eightctl.js";
import { FreeSleepAdapter } from "../src/adapters/freesleep.js";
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
  it("retries rate-limited commands with backoff and separates negative temps with --", async () => {
    let calls = 0;
    let tempArgs: string[] = [];
    const adapter = new EightctlAdapter({
      maxRetries: 2,
      sleep: async () => undefined,
      runner: async (_bin, args) => {
        calls += 1;
        if (args[0] === "temp") tempArgs = args;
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
    expect(tempArgs).toEqual(["temp", "--side", "solo", "--", "-10"]);
    expect(calls).toBeGreaterThan(1);
  });

  it("rejects empty or unrecognized status output and redacts credentials", async () => {
    const adapter = new EightctlAdapter({
      maxRetries: 0,
      runner: async () => ({ code: 0, stdout: "{}", stderr: "" }),
    });
    await expect(adapter.status("solo")).rejects.toThrow(/unrecognized status/i);

    const sanitized = sanitizeCliError("Auth failed Bearer eyJabc.def.ghi for user@example.com");
    expect(sanitized).not.toContain("eyJabc");
    expect(sanitized).not.toContain("user@example.com");
  });
});

describe("freesleep adapter", () => {
  it("clamps out-of-range device temperatures instead of throwing", () => {
    const adapter = new FreeSleepAdapter("http://127.0.0.1:3000");
    const status = (
      adapter as unknown as {
        toStatus: (payload: unknown, side: string) => { level: number; powered: boolean };
      }
    ).toStatus({ left: { isOn: true, targetTemperatureF: 50, currentTemperatureF: 52 } }, "left");
    expect(status.powered).toBe(true);
    expect(status.level).toBe(-100);
  });
});
