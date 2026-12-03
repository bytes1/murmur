"use client";

import { useEffect, useMemo } from "react";
import * as THREE from "three";

interface WorldLabelSpriteProps {
  text: string;
  badge?: string;
  accentHex: string;
  highlighted?: boolean;
  position: readonly [number, number, number];
  scaleWidth?: number;
  scaleHeight?: number;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

/**
 * Pure Three.js sprite label rendered via an offscreen 2D CanvasTexture.
 * Replaces DOM `<Html>` portals to eliminate React 19 `removeChild` unmount
 * races, avoid CSS perspective blow-up near the camera, and keep labels crisp
 * and bounded inside the WebGL canvas on all viewports.
 */
export function WorldLabelSprite({
  text,
  badge,
  accentHex,
  highlighted = false,
  position,
  scaleWidth = 3.8,
  scaleHeight = 0.84,
}: WorldLabelSpriteProps) {
  const texture = useMemo(() => {
    if (typeof document === "undefined") return null;
    const width = 512;
    const height = 112;
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;

    ctx.clearRect(0, 0, width, height);

    ctx.font = "600 32px Inter, 'Segoe UI', system-ui, sans-serif";
    const textWidth = ctx.measureText(text).width;

    let badgeWidth = 0;
    if (badge) {
      ctx.font = "700 22px 'JetBrains Mono', ui-monospace, monospace";
      badgeWidth = ctx.measureText(badge).width + 26;
    }

    const dotSpace = 34;
    const gap = badge ? 18 : 0;
    const padX = 28;
    const pillWidth = Math.min(
      width - 16,
      Math.max(180, padX * 2 + dotSpace + textWidth + gap + badgeWidth),
    );
    const pillHeight = 72;
    const x0 = (width - pillWidth) / 2;
    const y0 = (height - pillHeight) / 2;

    // Pill background — sleek translucent dark glass
    drawRoundedRect(ctx, x0, y0, pillWidth, pillHeight, 36);
    ctx.fillStyle = highlighted
      ? "rgba(8, 19, 32, 0.92)"
      : "rgba(9, 15, 25, 0.74)";
    ctx.fill();

    // Crisp subtle border
    ctx.lineWidth = highlighted ? 3.5 : 2;
    ctx.strokeStyle = highlighted ? accentHex : "rgba(148, 163, 184, 0.36)";
    ctx.stroke();

    // Accent dot
    const dotX = x0 + padX + 8;
    const centerY = y0 + pillHeight / 2;
    ctx.beginPath();
    ctx.arc(dotX, centerY, 9, 0, Math.PI * 2);
    ctx.fillStyle = accentHex;
    ctx.fill();

    // Primary label
    ctx.font = "600 32px Inter, 'Segoe UI', system-ui, sans-serif";
    ctx.fillStyle = highlighted ? "#ffffff" : "#e2e8f0";
    ctx.textBaseline = "middle";
    ctx.textAlign = "left";
    const textX = dotX + 24;
    ctx.fillText(text, textX, centerY + 1);

    // Optional compact monospace badge
    if (badge) {
      const bx = textX + textWidth + 16;
      const by = centerY - 19;
      drawRoundedRect(ctx, bx, by, badgeWidth, 38, 10);
      ctx.fillStyle = highlighted
        ? "rgba(16, 185, 129, 0.24)"
        : "rgba(30, 41, 59, 0.9)";
      ctx.fill();

      ctx.font = "700 22px 'JetBrains Mono', ui-monospace, monospace";
      ctx.fillStyle = highlighted ? "#6ee7b7" : "#94a3b8";
      ctx.textAlign = "center";
      ctx.fillText(badge, bx + badgeWidth / 2, centerY + 1);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  }, [text, badge, accentHex, highlighted]);

  useEffect(() => {
    return () => {
      texture?.dispose();
    };
  }, [texture]);

  if (!texture) return null;

  return (
    <sprite position={[position[0], position[1], position[2]]} scale={[scaleWidth, scaleHeight, 1]}>
      <spriteMaterial
        map={texture}
        transparent
        depthWrite={false}
        depthTest={false}
      />
    </sprite>
  );
}
