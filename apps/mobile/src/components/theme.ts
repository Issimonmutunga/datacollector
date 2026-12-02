import type { Tier } from "@fastmapper/core";

export const colors = {
  bg: "#F7F7F5",
  card: "#FFFFFF",
  text: "#1B1F23",
  muted: "#5E6670",
  border: "#E2E4E8",
  primary: "#0F6E56",
  primaryText: "#FFFFFF",
  chip: "#E8F3EF",
  danger: "#B3261E",
};

export const tierColors: Record<Tier, { bg: string; fg: string; label: string }> = {
  green: { bg: "#E3F4EA", fg: "#11643A", label: "Auto-filled" },
  amber: { bg: "#FFF3D6", fg: "#7A5200", label: "Check" },
  red: { bg: "#FDE4E1", fg: "#8C1D18", label: "Unsure" },
};
