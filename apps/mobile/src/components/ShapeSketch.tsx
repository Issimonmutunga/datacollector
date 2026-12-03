import type { GeoKind, GeoVertex } from "@fastmapper/core";
import { View } from "react-native";
import Svg, { Circle, Polygon, Polyline } from "react-native-svg";
import { colors } from "./theme";

interface Props {
  kind: GeoKind;
  vertices: readonly GeoVertex[];
  /** Where the collector is now (while recording). */
  here?: GeoVertex;
  width?: number;
  height?: number;
}

/**
 * A to-scale outline of the line or area being recorded, north up. No map
 * tiles needed, so it works fully offline; enough to spot a missed corner or a
 * GPS spike before saving.
 */
export function ShapeSketch({ kind, vertices, here, width = 300, height = 170 }: Props) {
  const all = here ? [...vertices, here] : [...vertices];
  if (!all.length) return null;

  const meanLat = all.reduce((s, v) => s + v.lat, 0) / all.length;
  const k = Math.cos((meanLat * Math.PI) / 180); // shrink longitude to keep the outline to scale
  const xs = all.map((v) => v.lon * k);
  const ys = all.map((v) => v.lat);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const pad = 14;
  const span = Math.max(maxX - minX, maxY - minY, 1e-7);
  const scale = Math.min((width - 2 * pad) / span, (height - 2 * pad) / span);
  const ox = (width - (maxX - minX) * scale) / 2;
  const oy = (height - (maxY - minY) * scale) / 2;
  const pt = (v: GeoVertex) => ({ x: ox + (v.lon * k - minX) * scale, y: height - (oy + (v.lat - minY) * scale) });
  const pts = vertices.map(pt);
  const str = pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
  const h = here ? pt(here) : undefined;

  return (
    <View style={{ alignItems: "center", marginVertical: 8, backgroundColor: colors.bg, borderRadius: 10 }}>
      <Svg width={width} height={height} accessibilityLabel={`Outline of ${vertices.length} recorded points`}>
        {kind === "geoshape" && pts.length >= 3 ? (
          <Polygon points={str} fill={colors.chip} stroke={colors.primary} strokeWidth={2} />
        ) : pts.length >= 2 ? (
          <Polyline points={str} fill="none" stroke={colors.primary} strokeWidth={2} />
        ) : null}
        {pts.map((p, i) => (
          <Circle key={i} cx={p.x} cy={p.y} r={i === pts.length - 1 ? 4.5 : 3} fill={colors.primary} />
        ))}
        {h ? <Circle cx={h.x} cy={h.y} r={6} fill="none" stroke={colors.danger} strokeWidth={2} /> : null}
      </Svg>
    </View>
  );
}
