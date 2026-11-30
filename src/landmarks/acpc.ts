/**
 * AC-PC space, as the AFIDs protocol sets it up (3D Slicer's ACPC Transform):
 * the A axis along the AC-PC line (PC to AC), the R axis normal to the midline
 * plane fitted to midline points (AC, PC, infracollicular sulcus, genu of the
 * corpus callosum), S = R x A; origin at the mid-commissural point (MCP).
 * Everything here is in a world frame of RAS mm; independent of the DOM.
 */
import type { V3 } from "./geometry";

export interface AcpcDef {
  ac: string;
  pc: string;
  /** midline points for the sagittal plane (AC and PC count too) */
  midline: string[];
}

export interface AcpcFrame {
  /** unit R, A, S axes of AC-PC space, in the world frame */
  axes: [V3, V3, V3];
  /** mid-commissural point, world */
  mcp: V3;
  /** AC-PC distance (mm) */
  acpcMm: number;
}

const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
const unit = (a: V3): V3 => scale(a, 1 / (Math.hypot(...a) || 1));
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** Eigenvector of the smallest eigenvalue of a symmetric 3x3 matrix (Jacobi rotations). */
export function smallestEigenvector(m: number[][]): V3 {
  const a = m.map((r) => r.slice());
  const v = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let sweep = 0; sweep < 50; sweep++) {
    let off = 0;
    for (let p = 0; p < 3; p++) for (let q = p + 1; q < 3; q++) off += a[p][q] ** 2;
    if (off < 1e-20) break;
    for (let p = 0; p < 3; p++)
      for (let q = p + 1; q < 3; q++) {
        if (Math.abs(a[p][q]) < 1e-30) continue;
        const th = (a[q][q] - a[p][p]) / (2 * a[p][q]);
        const t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        for (let k = 0; k < 3; k++) {
          const akp = a[k][p], akq = a[k][q];
          a[k][p] = c * akp - s * akq;
          a[k][q] = s * akp + c * akq;
        }
        for (let k = 0; k < 3; k++) {
          const apk = a[p][k], aqk = a[q][k];
          a[p][k] = c * apk - s * aqk;
          a[q][k] = s * apk + c * aqk;
        }
        for (let k = 0; k < 3; k++) {
          const vkp = v[k][p], vkq = v[k][q];
          v[k][p] = c * vkp - s * vkq;
          v[k][q] = s * vkp + c * vkq;
        }
      }
  }
  const i = [0, 1, 2].reduce((b, k) => (a[k][k] < a[b][b] ? k : b), 0);
  return [v[0][i], v[1][i], v[2][i]];
}

/** The AC-PC frame from AC, PC and midline points (world RAS mm). */
export function acpcFrame(ac: V3, pc: V3, midline: V3[]): AcpcFrame {
  const A = unit(sub(ac, pc));
  const pts = [ac, pc, ...midline];
  const c = scale(pts.reduce((s, p) => [s[0] + p[0], s[1] + p[1], s[2] + p[2]] as V3, [0, 0, 0] as V3), 1 / pts.length);
  const cov = [0, 1, 2].map((i) => [0, 1, 2].map((j) => pts.reduce((s, p) => s + (p[i] - c[i]) * (p[j] - c[j]), 0)));
  let n = smallestEigenvector(cov);
  if (n[0] < 0) n = scale(n, -1); // towards R
  // the AC-PC line is kept exactly; the midline plane only sets the roll
  const R = unit(sub(n, scale(A, dot(n, A))));
  const S = cross(R, A);
  return { axes: [R, A, S], mcp: scale([ac[0] + pc[0], ac[1] + pc[1], ac[2] + pc[2]], 0.5), acpcMm: Math.hypot(...sub(ac, pc)) };
}

/** World point -> AC-PC coordinates (mm; R, A, S from the MCP). */
export const toAcpc = (f: AcpcFrame, p: V3): V3 => {
  const d = sub(p, f.mcp);
  return [dot(d, f.axes[0]), dot(d, f.axes[1]), dot(d, f.axes[2])];
};

/** AC-PC coordinates -> world. */
export const fromAcpc = (f: AcpcFrame, q: V3): V3 =>
  [0, 1, 2].map((k) => f.mcp[k] + q[0] * f.axes[0][k] + q[1] * f.axes[1][k] + q[2] * f.axes[2][k]) as V3;

/**
 * Template point -> subject world by the two AC-PC frames, scaled by the ratio of
 * AC-PC distances (a similarity transform anchored at the commissures).
 */
export const acpcSimilarity = (tpl: AcpcFrame, subj: AcpcFrame) => (p: V3): V3 =>
  fromAcpc(subj, scale(toAcpc(tpl, p), subj.acpcMm / tpl.acpcMm));

/**
 * Similarity transform (rotation, one scale, translation) that best maps points a
 * to points b (least squares; Horn's quaternion method), as a function.
 */
export function fitSimilarity(a: V3[], b: V3[]): (p: V3) => V3 {
  const n = a.length;
  const ca = scale(a.reduce((s, p) => [s[0] + p[0], s[1] + p[1], s[2] + p[2]] as V3, [0, 0, 0] as V3), 1 / n);
  const cb = scale(b.reduce((s, p) => [s[0] + p[0], s[1] + p[1], s[2] + p[2]] as V3, [0, 0, 0] as V3), 1 / n);
  const A = a.map((p) => sub(p, ca));
  const B = b.map((p) => sub(p, cb));
  const S = [0, 1, 2].map((i) => [0, 1, 2].map((j) => A.reduce((s, p, k) => s + p[i] * B[k][j], 0)));
  const [[xx, xy, xz], [yx, yy, yz], [zx, zy, zz]] = S;
  const N = [
    [xx + yy + zz, yz - zy, zx - xz, xy - yx],
    [yz - zy, xx - yy - zz, xy + yx, zx + xz],
    [zx - xz, xy + yx, -xx + yy - zz, yz + zy],
    [xy - yx, zx + xz, yz + zy, -xx - yy + zz],
  ];
  // largest eigenvector of N by power iteration on N + c I (c makes it positive definite)
  const c = 1 + Math.abs(xx) + Math.abs(yy) + Math.abs(zz) + Math.abs(xy) + Math.abs(xz) + Math.abs(yx) + Math.abs(yz) + Math.abs(zx) + Math.abs(zy);
  let q = [1, 0.1, 0.1, 0.1];
  for (let it = 0; it < 500; it++) {
    const r = N.map((row, i) => row.reduce((s, v, j) => s + v * q[j], 0) + c * q[i]);
    const nr = Math.hypot(...r);
    q = r.map((v) => v / nr);
  }
  const [w, x, y, z] = q;
  const R = [
    [w * w + x * x - y * y - z * z, 2 * (x * y - w * z), 2 * (x * z + w * y)],
    [2 * (x * y + w * z), w * w - x * x + y * y - z * z, 2 * (y * z - w * x)],
    [2 * (x * z - w * y), 2 * (y * z + w * x), w * w - x * x - y * y + z * z],
  ];
  const rot = (p: V3): V3 => [0, 1, 2].map((i) => R[i][0] * p[0] + R[i][1] * p[1] + R[i][2] * p[2]) as V3;
  const sa = A.reduce((s, p) => s + dot(p, p), 0);
  const k = A.reduce((s, p, i) => s + dot(B[i], rot(p)), 0) / (sa || 1);
  return (p: V3) => {
    const r = rot(sub(p, ca));
    return [cb[0] + k * r[0], cb[1] + k * r[1], cb[2] + k * r[2]];
  };
}
