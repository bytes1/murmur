"use client";

import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { seededUnit } from "../../config/landscape";

interface RoofProps {
  position: [number, number, number];
  width: number;
  length: number;
  rise: number;
  color: string;
  beam?: string;
}

export function GabledRoof({ position, width, length, rise, color, beam = "#684936" }: RoofProps) {
  const tiles = useRef<THREE.InstancedMesh>(null);
  const columns = Math.ceil(length / 0.32);
  const rows = Math.ceil(Math.hypot(rise, width / 2) / 0.29);
  const walls = useMemo(() => {
    const profile = new THREE.Shape();
    profile.moveTo(-width / 2, -0.06);
    profile.lineTo(0, rise);
    profile.lineTo(width / 2, -0.06);
    profile.closePath();
    const geometry = new THREE.ExtrudeGeometry(profile, { depth: length - 0.2, bevelEnabled: false });
    geometry.translate(0, 0, -length / 2 + 0.1);
    return geometry;
  }, [length, rise, width]);
  useEffect(() => () => walls.dispose(), [walls]);

  useLayoutEffect(() => {
    const batch = tiles.current;
    if (!batch) return;
    const transform = new THREE.Object3D();
    const tile = new THREE.Color();
    const halfWidth = width / 2;
    const slant = Math.hypot(halfWidth, rise);
    for (let side = 0; side < 2; side++) {
      const sign = side === 0 ? 1 : -1;
      for (let row = 0; row < rows; row++) {
        for (let col = 0; col < columns; col++) {
          const i = (side * rows + row) * columns + col;
          const fraction = (row + 0.5) / rows;
          transform.position.set(
            sign * halfWidth * fraction,
            rise * (1 - fraction) + 0.04,
            (col + 0.5) * length / columns - length / 2 + (row % 2 === 0 ? 0.028 : -0.028),
          );
          transform.rotation.set(0, 0, -sign * Math.atan2(rise, halfWidth));
          transform.scale.set(slant / rows * 1.12, 0.095 + seededUnit(i + 17) * 0.037, length / columns * 0.95);
          transform.updateMatrix();
          batch.setMatrixAt(i, transform.matrix);
          batch.setColorAt(i, tile.set(color).multiplyScalar(0.79 + seededUnit(i + 731) * 0.4));
        }
      }
    }
    batch.instanceMatrix.needsUpdate = true;
    if (batch.instanceColor) batch.instanceColor.needsUpdate = true;
    batch.computeBoundingSphere();
  }, [color, columns, length, rise, rows, width]);

  const angle = Math.atan2(rise, width / 2);
  const rafter = Math.hypot(rise, width / 2) + 0.16;
  return (
    <group position={position}>
      <mesh geometry={walls} castShadow receiveShadow>
        <meshStandardMaterial color="#d1b38a" roughness={0.88} />
      </mesh>
      <instancedMesh ref={tiles} args={[undefined, undefined, columns * rows * 2]} castShadow receiveShadow>
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial roughness={0.87} />
      </instancedMesh>
      {[-1, 1].flatMap((face) => [-1, 1].map((side) => (
        <mesh key={`${face}-${side}`} position={[side * width / 4, rise / 2, face * length / 2]} rotation-z={-side * angle} castShadow receiveShadow>
          <boxGeometry args={[rafter, 0.15, 0.15]} />
          <meshStandardMaterial color={beam} roughness={0.84} />
        </mesh>
      )))}
      <mesh position={[0, rise + 0.04, 0]} rotation-x={Math.PI / 2} castShadow>
        <cylinderGeometry args={[0.11, 0.11, length + 0.18, 8]} />
        <meshStandardMaterial color={color} roughness={0.84} />
      </mesh>
    </group>
  );
}

export function StonePortal({ position, width, height, color = "#d8bd95", inset, rotation = 0 }: {
  position: [number, number, number];
  width: number;
  height: number;
  color?: string;
  inset?: string;
  rotation?: number;
}) {
  const { trim, opening } = useMemo(() => {
    const half = width / 2;
    const spring = height - half;
    const thickness = Math.min(0.18, width * 0.19);
    const shape = new THREE.Shape();
    shape.moveTo(-half, 0);
    shape.lineTo(-half, spring);
    shape.absarc(0, spring, half, Math.PI, 0, true);
    shape.lineTo(half, 0);
    shape.lineTo(half - thickness, 0);
    shape.lineTo(half - thickness, spring);
    shape.absarc(0, spring, half - thickness, 0, Math.PI, false);
    shape.lineTo(-half + thickness, 0);
    shape.closePath();

    const backing = new THREE.Shape();
    backing.moveTo(-half + thickness * 0.5, 0);
    backing.lineTo(-half + thickness * 0.5, spring);
    backing.absarc(0, spring, half - thickness * 0.5, Math.PI, 0, true);
    backing.lineTo(half - thickness * 0.5, 0);
    backing.closePath();
    return {
      trim: new THREE.ExtrudeGeometry(shape, { depth: 0.12, bevelEnabled: true, bevelSegments: 1, bevelSize: 0.028, bevelThickness: 0.027, curveSegments: 8 }),
      opening: new THREE.ShapeGeometry(backing, 8),
    };
  }, [height, width]);
  useEffect(() => () => { trim.dispose(); opening.dispose(); }, [opening, trim]);

  return (
    <group position={position} rotation-y={rotation}>
      <mesh geometry={trim} castShadow receiveShadow>
        <meshStandardMaterial color={color} roughness={0.82} />
      </mesh>
      {inset && <mesh geometry={opening} position-z={0.014}>
        <meshStandardMaterial color={inset} roughness={0.73} />
      </mesh>}
      <mesh position={[0, height - 0.014, 0.10]} castShadow>
        <boxGeometry args={[width * 0.22, width * 0.16, 0.13]} />
        <meshStandardMaterial color={color} roughness={0.71} />
      </mesh>
    </group>
  );
}
