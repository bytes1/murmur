import { COTTAGE_LOTS, PLAZA_OUTLINE, riverX, RIVER_BRIDGES } from "../config/landscape";
import { streetControlPoint, VILLAGE_STREETS } from "../navigation/nav-graph";

export function VillageMapLandscape({ center, scale }: { center: number; scale: number }) {
  const point = (x: number, z: number) => `${center + x * scale},${center + z * scale}`;
  const river = Array.from({ length: 31 }, (_, i) => {
    const z = (i / 30 * 2 - 1) * center / scale;
    return `${i === 0 ? "M" : "L"}${point(riverX(z), z)}`;
  }).join(" ");
  return (
    <g aria-hidden="true" pointerEvents="none">
      <rect width={center * 2} height={center * 2} rx={center * 0.055} fill="#263e34" />
      <path d={`M${point(-42, -40)} Q${point(-8, -65)} ${point(22, -36)} Q${point(37, -2)} ${point(25, 32)} Q${point(-7, 49)} ${point(-35, 29)} Q${point(-50, 4)} ${point(-42, -40)}Z`} fill="#465b3c" />
      <path d={river} fill="none" stroke="#599481" strokeWidth={scale * 5.25} />
      <path d={river} fill="none" stroke="#457e78" strokeWidth={scale * 3.6} />
      {VILLAGE_STREETS.map(([a, b], index) => (
        <path key={`${a.id}-${b.id}`}
          d={`M${point(a.x, a.z)} Q${point(...streetControlPoint(a, b, index))} ${point(b.x, b.z)}`}
          fill="none" stroke="#a58d6b" strokeWidth={scale * 1.23} strokeLinecap="round" />
      ))}
      <polygon points={PLAZA_OUTLINE.map(([x, z]) => point(x, z)).join(" ")} fill="#918571" />
      {RIVER_BRIDGES.map((z) => (
        <path key={z} d={`M${point(riverX(z) - 3.6, z)} H${center + (riverX(z) + 3.6) * scale}`} stroke="#c39b6b" strokeWidth={scale * 1.04} />
      ))}
      {COTTAGE_LOTS.map(({ x, z }) => (
        <rect key={x} x={center + x * scale - 1} y={center + z * scale - 1} width={2 * scale} height={1.25 * scale} rx={0.6} fill="#a76b54" />
      ))}
    </g>
  );
}
