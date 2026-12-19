import * as THREE from 'three';

/**
 * Procedural body builder. Everything is an indexed vertex soup swept from
 * half-profile cross-sections: a half profile lists points along the right
 * side from bottom to top (the trailing points form the deck/top surface),
 * the mesher mirrors it, skins consecutive sections with quads and closes the
 * ends with inset caps, so every edge carries a highlight. Parts are tagged
 * with a role; buildRoles() splits the soup into one geometry per material.
 */

export type HalfProfile = Array<[number, number]>;  // [x >= 0, y]

export interface Section {
  z: number;
  profile: HalfProfile;
}

export const Role = {
  Paint: 0, Stripe: 1, Carbon: 2, Chrome: 3, Glass: 4,
  Head: 5, Tail: 6, Tire: 7, Rim: 8, Interior: 9, Amber: 10,
} as const;
export type RoleId = (typeof Role)[keyof typeof Role];

export class Mesher {
  private pos: number[] = [];
  private uv: number[] = [];
  private role: number[] = [];
  private idx: number[] = [];
  private v = 0;
  // Unevenly spaced rings surround the wheel openings. Weight the tangents
  // along and across the surface separately to keep the highlights continuous.
  private sweepNormals = new Map<number, [number,number,number]>();


  /** Rounded-rect half profile (bottom to top along the right side). */
  static rect(hw: number, hh: number, r: number, yc: number, taper = 0, corner = 2): HalfProfile {
    const rr = Math.min(r, hw * 0.98, hh * 0.98);
    const pts: HalfProfile = [[hw, yc - hh + rr]];
    if (yc + hh - rr > yc - hh + rr) pts.push([hw, yc + hh - rr]);
    for (let k = 1; k <= corner; k++) {
      const a = (k / corner) * (Math.PI / 2);
      pts.push([hw - rr + Math.cos(a) * rr, yc + hh - rr + Math.sin(a) * rr]);
    }
    return pts.map(([x, y]) => [x * (1 + taper * ((y - yc) / Math.max(1e-4, hh))), y]);
  }

  /**
   * Free-form half profile: side wall from ySideLow to ySideHigh, then the
   * deck curve inward (fender peaks, hood dips). Points must have x >= 0 and
   * the last point should reach x ~ 0 (centreline).
   */
  static deck(hw: number, ySideLow: number, ySideHigh: number, deckPts: HalfProfile): HalfProfile {
    const pts: HalfProfile = [[hw, ySideLow], [hw, ySideHigh]];
    for (const [x, y] of deckPts) pts.push([x, y]);
    return pts;
  }

  private ringOf(s: Section): { pts: Array<[number, number, number]>; arc: number[] } {
    const half = s.profile;
    const pts: Array<[number, number, number]> = [];
    for (const [x, y] of half) pts.push([x, y, s.z]);
    for (let i = half.length - 2; i >= 0; i--) pts.push([-half[i][0], half[i][1], s.z]);
    const arc: number[] = [0];
    let acc = 0;
    for (let i = 1; i < pts.length; i++) {
      acc += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
      arc.push(acc);
    }
    return { pts, arc };
  }

  addLoft(sections: Section[], role: number, opts: { capStart?: number; capEnd?: number } = {}): void {
    const sec = sections.filter((s) => s.profile.length >= 2);
    if (sec.length < 2) return;
    const rings = sec.map((s) => this.ringOf(s));
    const vStart = this.v;
    let vDist = 0;
    for (let s = 0; s < rings.length; s++) {
      const ring = rings[s];
      const circ = ring.arc[ring.arc.length - 1] || 1;
      if (s > 0) vDist += Math.abs(sec[s].z - sec[s - 1].z);
      for (let i = 0; i < ring.pts.length; i++) {
        this.pos.push(ring.pts[i][0], ring.pts[i][1], ring.pts[i][2]);
        this.uv.push(ring.arc[i] / Math.max(0.2, circ), vDist);
        this.role.push(role);
      }
      this.v += ring.pts.length;
    }
    for (let s = 0; s < rings.length - 1; s++) {
      const a = rings[s].pts.length, b = rings[s + 1].pts.length;
      const n = Math.min(a, b);
      const aBase = vStart + s * a;
      const bBase = vStart + (s + 1) * b;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        this.idx.push(aBase + i, aBase + j, bBase + j, aBase + i, bBase + j, bBase + i);
      }
    }
    if(rings.length>=20){
      const across=new THREE.Vector3(),along=new THREE.Vector3();
      const width=rings[0].pts.length;
      for(let i=0;i<rings.length;i++){
        const prev=rings[Math.max(i-1,0)].pts,next=rings[Math.min(i+1,rings.length-1)].pts;
        const row=rings[i].pts;
        for(let j=1;j<width-1;j++){
          const a=prev[j],b=next[j],u=row[j-1],v=row[j+1];
          along.set(b[0]-a[0],b[1]-a[1],b[2]-a[2]);
          across.set(v[0]-u[0],v[1]-u[1],v[2]-u[2]);
          across.cross(along).normalize();
          this.sweepNormals.set(vStart+i*width+j, [across.x,across.y,across.z]);
        }
      }
    }
    if (opts.capStart) this.cap(sec, rings, vStart, 0, opts.capStart, role);
    if (opts.capEnd) this.cap(sec, rings, vStart, sec.length - 1, opts.capEnd, role);
  }

  private cap(sec: Section[], rings: Array<{ pts: Array<[number, number, number]> }>,
      vStart: number, sIdx: number, inset: number, role: number): void {
    const ring = rings[sIdx].pts;
    // Duplicate the perimeter to keep flat end-cap normals off the body panels.
    const base = this.v;
    for (const p of ring) {
      this.pos.push(...p);
      this.uv.push(0,0);
      this.role.push(role);
      this.v++;
    }
    const z = sec[sIdx].z;
    let cx = 0, cy = 0;
    for (const p of ring) { cx += p[0]; cy += p[1]; }
    cx /= ring.length; cy /= ring.length;
    const center = this.v;
    this.pos.push(cx, cy, z + (sIdx === 0 ? -inset : inset));
    this.uv.push(0.5, 0.5);
    this.role.push(role);
    this.v++;
    for (let i = 0; i < ring.length; i++) {
      const j = (i + 1) % ring.length;
      if (sIdx === 0) this.idx.push(center, base + j, base + i);
      else this.idx.push(center, base + i, base + j);
    }
  }

  /** Sweep an open cross section with shared normals along its length. */
  addStrip(rows: [number, number, number][][], role: number): void {
    const width = rows[0]?.length ?? 0;
    for (const [i, row] of rows.entries()) {
      for (const [j, point] of row.entries()) {
        this.pos.push(...point);
        this.uv.push(j / (width - 1), i / (rows.length - 1));
        this.role.push(role);
        const v = this.v++;
        if (i && j) {
          this.idx.push(v - width - 1, v - width, v, v - width - 1, v, v - 1);
        }
      }
    }
  }

  /** Flat polygon panel with an extrusion thickness along `up`. */
  addPanel(points: Array<[number, number, number]>, role: number, thickness = 0.02,
      up: [number, number, number] = [0, 1, 0]): void {
    const n = points.length;
    if (n < 3) return;
    const base = this.v;
    for (const side of [0, 1]) {
      for (const [x, y, z] of points) {
        this.pos.push(x + up[0] * thickness * side, y + up[1] * thickness * side, z + up[2] * thickness * side);
        this.uv.push(0, 0);
        this.role.push(role);
      }
    }
    this.v += n * 2;
    for (let i = 1; i < n - 1; i++) {
      this.idx.push(base, base + i, base + i + 1);
      this.idx.push(base + n, base + n + i + 1, base + n + i);
    }
    // side walls
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      this.idx.push(base + i, base + n + i, base + n + j, base + i, base + n + j, base + j);
    }
  }

  /** Tapered cylinder between two points (exhausts, mirrors, roll bars). */
  addTube(a: [number, number, number], b: [number, number, number],
      radius: number, radial: number, role: number, r2 = radius): void {
    const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
    const len = Math.hypot(dx, dy, dz) || 1;
    const d: [number, number, number] = [dx / len, dy / len, dz / len];
    let ax: [number, number, number] = Math.abs(d[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
    let qx = d[1] * ax[2] - d[2] * ax[1], qy = d[2] * ax[0] - d[0] * ax[2], qz = d[0] * ax[1] - d[1] * ax[0];
    const ql = Math.hypot(qx, qy, qz) || 1;
    qx /= ql; qy /= ql; qz /= ql;
    const px = d[1] * qz - d[2] * qy, py = d[2] * qx - d[0] * qz, pz = d[0] * qy - d[1] * qx;
    const base = this.v;
    for (const [end, r] of [[a, radius], [b, r2]] as Array<[[number, number, number], number]>) {
      for (let i = 0; i < radial; i++) {
        const ang = (i / radial) * Math.PI * 2;
        const ca = Math.cos(ang) * r, sa = Math.sin(ang) * r;
        this.pos.push(end[0] + qx * ca + px * sa, end[1] + qy * ca + py * sa, end[2] + qz * ca + pz * sa);
        this.uv.push(i / radial, end === a ? 0 : 1);
        this.role.push(role);
      }
    }
    this.v += radial * 2;
    for (let i = 0; i < radial; i++) {
      const j = (i + 1) % radial;
      this.idx.push(base + i, base + j, base + radial + j, base + i, base + radial + j, base + radial + i);
    }
    // end caps
    const capA = this.v;
    this.pos.push(a[0], a[1], a[2]); this.uv.push(0.5, 0); this.role.push(role); this.v++;
    for (let i = 0; i < radial; i++) {
      const j = (i + 1) % radial;
      this.idx.push(capA, base + j, base + i);
    }
    const capB = this.v;
    this.pos.push(b[0], b[1], b[2]); this.uv.push(0.5, 1); this.role.push(role); this.v++;
    for (let i = 0; i < radial; i++) {
      const j = (i + 1) % radial;
      this.idx.push(capB, base + radial + i, base + radial + j);
    }
  }

  trisFor(role: number): number {
    let count = 0;
    for (let i = 0; i < this.idx.length; i += 3) {
      if (this.role[this.idx[i]] === role && this.role[this.idx[i + 1]] === role &&
          this.role[this.idx[i + 2]] === role) count++;
    }
    return count;
  }

  /** Extract the faces of the given roles into one geometry with colours. */
  buildRoles(roles: number[], colorFor: (role: number) => [number, number, number]): THREE.BufferGeometry | null {
    const roleSet = new Set(roles);
    const remap = new Map<number, number>();
    const pos: number[] = [];
    const uv: number[] = [];
    const col: number[] = [];
    const idx: number[] = [];
    for (let i = 0; i < this.idx.length; i += 3) {
      const a = this.idx[i], b = this.idx[i + 1], c = this.idx[i + 2];
      if (!roleSet.has(this.role[a])) continue;
      for (const v of [a, b, c]) {
        let m = remap.get(v);
        if (m === undefined) {
          m = pos.length / 3;
          remap.set(v, m);
          pos.push(this.pos[v * 3], this.pos[v * 3 + 1], this.pos[v * 3 + 2]);
          uv.push(this.uv[v * 2], this.uv[v * 2 + 1]);
          const [r, g, bb] = colorFor(this.role[v]);
          col.push(r, g, bb);
        }
        idx.push(m);
      }
    }
    if (!idx.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    if(this.sweepNormals.size){
      for(const [index,id] of remap){
        const n=this.sweepNormals.get(index);
        if(n)g.attributes.normal.setXYZ(id,...n);
      }
    }
    g.computeBoundingSphere();
    return g;
  }
}
