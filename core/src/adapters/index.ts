import type { VitalctlConfig } from "../config.js";
import { EightctlAdapter } from "./eightctl.js";
import { FreeSleepAdapter } from "./freesleep.js";
import { MockPodAdapter } from "./mock.js";
import type { PodAdapter } from "./types.js";

export function createAdapter(config: VitalctlConfig): PodAdapter {
  switch (config.adapter) {
    case "mock":
      return new MockPodAdapter();
    case "freesleep":
      return new FreeSleepAdapter(config.freesleepUrl);
    case "eightctl":
    default:
      return new EightctlAdapter({ bin: config.eightctlBin });
  }
}

export type { PodAdapter, PodStatus } from "./types.js";
export { MockPodAdapter } from "./mock.js";
export { EightctlAdapter } from "./eightctl.js";
export { FreeSleepAdapter } from "./freesleep.js";
