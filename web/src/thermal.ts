export type ThermalMode = "off" | "cool" | "warm" | "neutral";

export function thermalMode(powered: boolean, level: number): ThermalMode {
  if (!powered) return "off";
  if (level <= -8) return "cool";
  if (level >= 8) return "warm";
  return "neutral";
}
