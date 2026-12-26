import type { PodSide } from "../config.js";
import {
  clampLevel,
  levelToFahrenheit,
  type PodAdapter,
  type PodStatus,
} from "./types.js";

interface SideState {
  powered: boolean;
  level: number;
}

export class MockPodAdapter implements PodAdapter {
  readonly name = "mock";
  private sides: Record<PodSide, SideState> = {
    left: { powered: false, level: 0 },
    right: { powered: false, level: 0 },
    solo: { powered: false, level: 0 },
  };
  private activeSide: PodSide = "solo";

  async status(side?: PodSide): Promise<PodStatus> {
    const useSide = side ?? this.activeSide;
    return this.snapshot(useSide);
  }

  async powerOn(side: PodSide): Promise<PodStatus> {
    this.activeSide = side;
    this.apply(side, (state) => {
      state.powered = true;
    });
    return this.snapshot(side);
  }

  async powerOff(side: PodSide): Promise<PodStatus> {
    this.activeSide = side;
    this.apply(side, (state) => {
      state.powered = false;
    });
    return this.snapshot(side);
  }

  async setTemp(level: number, side: PodSide): Promise<PodStatus> {
    const next = clampLevel(level);
    this.activeSide = side;
    this.apply(side, (state) => {
      state.level = next;
      state.powered = true;
    });
    return this.snapshot(side);
  }

  private apply(side: PodSide, mutate: (state: SideState) => void): void {
    if (side === "solo") {
      mutate(this.sides.solo);
      mutate(this.sides.left);
      mutate(this.sides.right);
      return;
    }
    mutate(this.sides[side]);
    this.sides.solo = { ...this.sides[side] };
  }

  private snapshot(side: PodSide): PodStatus {
    const current = this.sides[side];
    return {
      adapter: this.name,
      powered: current.powered,
      side,
      level: current.level,
      targetLevel: current.level,
      currentTempF: current.powered ? levelToFahrenheit(current.level) : null,
      targetTempF: levelToFahrenheit(current.level),
      sides: {
        left: { ...this.sides.left },
        right: { ...this.sides.right },
        solo: { ...this.sides.solo },
      },
    };
  }
}
