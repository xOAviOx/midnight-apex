import * as THREE from 'three';
import { HALF_BASE } from './Suspension';
import type { Look } from './Custom';

// Project onto body panels in car space, so the design follows flared arches,
// separate bumpers and trim without stretching with their individual UVs.
export function paintBody(mat: THREE.MeshPhysicalMaterial, geo: THREE.BufferGeometry, look: Look) {
  mat.metalness = [0.16, 0.63, 0.39][look.finish];
  mat.roughness = [0.26, 0.24, 0.56][look.finish];
  mat.clearcoat = [1, 1, 0.25][look.finish];
  mat.clearcoatRoughness = [0.075, 0.115, 0.44][look.finish];
  // Contact shading in the sill returns, inner arches and wheel wells.
  const { position: p, uv, color } = geo.attributes;
  for (let i = 0; i < p.count; i++) {
    const x = Math.abs(p.getX(i)),
      y = p.getY(i),
      z = Math.abs(p.getZ(i));
    const wall = THREE.MathUtils.smoothstep(x, 0.65, 1);
    const liner = Math.abs(z - HALF_BASE) < 0.403 && y < 0.75 ? wall : 1;
    const shade = (0.36 + 0.64 * THREE.MathUtils.smoothstep(y, 0.11, 0.63)) * (0.29 + 0.71 * liner);
    color.setXYZ(i, shade, shade, shade);
  }
  if (!look.vinyl) {
    mat.color.set(look.paint);
    return;
  }
  const canvas = document.createElement('canvas');
  canvas.width = 2048;
  canvas.height = 1024;
  const c = canvas.getContext('2d')!;
  c.fillStyle = look.paint;
  c.fillRect(0, 0, 2048, 1024);
  c.fillStyle = c.strokeStyle = look.ink;
  const top = look.vinyl === 1;

  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      y = p.getY(i),
      z = p.getZ(i);
    uv.setXY(i, top ? 0.5 + x / 2.6 : 0.5 + z / 5.6, top ? 0.5 + z / 5.6 : y / 2.8);
  }
  if (top) {
    for (const x of [826, 1052]) c.fillRect(x, 0, 170, 1024);
    for (const x of [798, 1240]) c.fillRect(x, 0, 10, 1024);
  } else {
    // World origin is at the middle of the sill. One metre spans 366 px.
    c.translate(1024, 1024);
    const slash = (x: number, y: number, len: number, h: number, skew: number) => {
      c.beginPath();
      c.moveTo(x, y);
      c.lineTo(x + len, y);
      c.lineTo(x + len + skew, y + h);
      c.lineTo(x + skew, y + h);
      c.fill();
    };
    if (look.vinyl === 2) {
      slash(-790, -275, 280, 180, 770);
      slash(-455, -275, 60, 180, 770);
      slash(-70, -124, 650, 29, -76);
      slash(-160, -84, 565, 6, -28);
    } else if (look.vinyl === 3) {
      c.fillRect(-1024, -181, 2048, 45);
      c.fillRect(-1024, -199, 2048, 9);
      c.beginPath();
      c.arc(15, -177, 102, 0, 2 * Math.PI);
      c.fill();
      c.lineWidth = 5;
      c.beginPath();
      c.arc(15, -177, 112, 0, 2 * Math.PI);
      c.stroke();
      c.fillStyle = look.paint;
      c.font = 'italic 900 133px Arial';
      c.textAlign = 'center';
      c.fillText('8', 15, -130);
    } else if (look.vinyl === 4) {
      for (let i = 0; i < 8; i++) slash(183 - i * 110, -275, 78 - i * 7, 200, -135);
      for (let i = 0; i < 6; i++)
        for (let j = 0; j < 4; j++)
          if ((i + j) % 2 === 0) slash(168 + i * 42 - j * 26, -259 + j * 39, 42, 39, -26);
      c.fillRect(-1024, -66, 2048, 14);
    } else {
      for (let i = 0; i < 31; i++)
        for (let j = 0; j < 6; j++) {
          const w = Math.max(0, 31 - i * 0.91 - j * 1.1);
          slash(-680 + 36 * i - 19 * j, -264 + j * 31, w, w, -w * 0.61);
        }
      slash(-795, -288, 1330, 9, -9);
    }
  }
  mat.color.set(0xffffff);
  const tex = (mat.map = new THREE.CanvasTexture(canvas));
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
}
