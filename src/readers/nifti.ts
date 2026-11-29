/**
 * NIfTI-1 images (.nii, .nii.gz), e.g. templates: read whole into memory (a 25 um
 * mouse template is ~150 MB), with a pyramid made here by halving each axis with
 * block means (floor sizes, as Imaris does), so pyramid levels map to level 0 by
 * exact factors. The 4th dimension, if any, is the channels.
 *
 * Positions on the page are voxel indices; `info.affine` (the sform, else the
 * qform) maps them to the image's world frame (RAS mm), the frame of template
 * coordinates.
 */
import { gunzip } from "../registration/nifti";
import type { Box, ImageInfo, ImageReader, Progress, ReadPlan, Volume, Voxels } from "./types";

type Arr = Uint8Array | Uint16Array | Float32Array;

interface Header {
  dims: [number, number, number, number];
  datatype: number;
  voxOffset: number;
  slope: number;
  inter: number;
  affine: number[];
  pixdim: [number, number, number];
  little: boolean;
}

function qformAffine(dv: DataView, le: boolean, pixdim: number[]): number[] {
  const b = dv.getFloat32(256, le), c = dv.getFloat32(260, le), d = dv.getFloat32(264, le);
  const a = Math.sqrt(Math.max(0, 1 - (b * b + c * c + d * d)));
  const qfac = dv.getFloat32(76, le) < 0 ? -1 : 1;
  const R = [
    a * a + b * b - c * c - d * d, 2 * (b * c - a * d), 2 * (b * d + a * c),
    2 * (b * c + a * d), a * a + c * c - b * b - d * d, 2 * (c * d - a * b),
    2 * (b * d - a * c), 2 * (c * d + a * b), a * a + d * d - c * c - b * b,
  ];
  const s = [pixdim[0], pixdim[1], pixdim[2] * qfac];
  const o = [dv.getFloat32(268, le), dv.getFloat32(272, le), dv.getFloat32(276, le)];
  return [
    R[0] * s[0], R[1] * s[1], R[2] * s[2], o[0],
    R[3] * s[0], R[4] * s[1], R[5] * s[2], o[1],
    R[6] * s[0], R[7] * s[1], R[8] * s[2], o[2],
    0, 0, 0, 1,
  ];
}

export function parseHeader(buf: ArrayBuffer): Header {
  const dv = new DataView(buf);
  let le = true;
  if (dv.getInt32(0, true) !== 348) {
    if (dv.getInt32(0, false) !== 348) throw new Error("Not a NIfTI-1 file");
    le = false;
  }
  const dim = Array.from({ length: 8 }, (_, i) => dv.getInt16(40 + 2 * i, le));
  const pix = Array.from({ length: 8 }, (_, i) => dv.getFloat32(76 + 4 * i, le));
  const dims: Header["dims"] = [dim[1], Math.max(1, dim[2]), Math.max(1, dim[3]), Math.max(1, dim[0] >= 4 ? dim[4] : 1)];
  const pixdim: Header["pixdim"] = [Math.abs(pix[1]) || 1, Math.abs(pix[2]) || 1, Math.abs(pix[3]) || 1];
  const sform = dv.getInt16(254, le);
  const qform = dv.getInt16(252, le);
  let affine: number[];
  if (sform > 0) {
    const row = (o: number) => [0, 1, 2, 3].map((i) => dv.getFloat32(o + 4 * i, le));
    affine = [...row(280), ...row(296), ...row(312), 0, 0, 0, 1];
  } else if (qform > 0) affine = qformAffine(dv, le, pixdim);
  else affine = [pixdim[0], 0, 0, 0, 0, pixdim[1], 0, 0, 0, 0, pixdim[2], 0, 0, 0, 0, 1];
  return {
    dims,
    datatype: dv.getInt16(70, le),
    voxOffset: Math.round(dv.getFloat32(108, le)),
    slope: dv.getFloat32(112, le) || 1,
    inter: dv.getFloat32(116, le) || 0,
    affine,
    pixdim,
    little: le,
  };
}

/** Voxels of one volume (channel) in a display type: uint8/uint16 kept, others float32. */
function voxels(buf: ArrayBuffer, h: Header, channel: number): Arr {
  const n = h.dims[0] * h.dims[1] * h.dims[2];
  const size: Record<number, number> = { 2: 1, 4: 2, 512: 2, 8: 4, 16: 4, 64: 8, 256: 1, 768: 4 };
  const bs = size[h.datatype];
  if (!bs) throw new Error(`NIfTI datatype ${h.datatype} is not supported`);
  const off = h.voxOffset + channel * n * bs;
  const dv = new DataView(buf, off, n * bs);
  const scaled = h.slope !== 1 || h.inter !== 0;
  if (!scaled && h.little && h.datatype === 2) return new Uint8Array(buf.slice(off, off + n));
  if (!scaled && h.little && h.datatype === 512) return new Uint16Array(buf.slice(off, off + 2 * n));
  const out = new Float32Array(n);
  const le = h.little;
  const get: (i: number) => number =
    h.datatype === 2 ? (i) => dv.getUint8(i)
    : h.datatype === 256 ? (i) => dv.getInt8(i)
    : h.datatype === 4 ? (i) => dv.getInt16(2 * i, le)
    : h.datatype === 512 ? (i) => dv.getUint16(2 * i, le)
    : h.datatype === 8 ? (i) => dv.getInt32(4 * i, le)
    : h.datatype === 768 ? (i) => dv.getUint32(4 * i, le)
    : h.datatype === 16 ? (i) => dv.getFloat32(4 * i, le)
    : (i) => dv.getFloat64(8 * i, le);
  for (let i = 0; i < n; i++) out[i] = get(i) * h.slope + h.inter;
  return out;
}

/** Block-mean halving of a (nz, ny, nx) volume: floor sizes, as Imaris pyramids. */
export function halve(src: Arr, shape: [number, number, number]): { data: Arr; shape: [number, number, number] } {
  const [nz, ny, nx] = shape;
  const s: [number, number, number] = [Math.max(1, nz >> 1), Math.max(1, ny >> 1), Math.max(1, nx >> 1)];
  const fz = nz > 1 ? 2 : 1, fy = ny > 1 ? 2 : 1, fx = nx > 1 ? 2 : 1;
  const out = new (src.constructor as new (n: number) => Arr)(s[0] * s[1] * s[2]);
  const k = 1 / (fz * fy * fx);
  for (let z = 0; z < s[0]; z++)
    for (let y = 0; y < s[1]; y++)
      for (let x = 0; x < s[2]; x++) {
        let sum = 0;
        for (let dz = 0; dz < fz; dz++)
          for (let dy = 0; dy < fy; dy++)
            for (let dx = 0; dx < fx; dx++) sum += src[((z * fz + dz) * ny + y * fy + dy) * nx + x * fx + dx];
        out[(z * s[1] + y) * s[2] + x] = src instanceof Float32Array ? sum * k : Math.round(sum * k);
      }
  return { data: out, shape: s };
}

/** Orientation string (X, Y, Z) of an affine: the RAS letter each voxel axis mostly increases towards. */
export function orientationOf(affine: number[]): string {
  const L = ["LR", "PA", "IS"];
  return [0, 1, 2]
    .map((c) => {
      const col = [affine[c], affine[4 + c], affine[8 + c]];
      const k = col.map(Math.abs).indexOf(Math.max(...col.map(Math.abs)));
      return L[k][col[k] > 0 ? 1 : 0];
    })
    .join("");
}

export class NiftiReader implements ImageReader {
  info: ImageInfo;
  private header: Header;
  /** per channel: levels (z, y, x data), made on first use */
  private pyramids = new Map<number, { data: Arr; shape: [number, number, number] }[]>();

  constructor(private buf: ArrayBuffer, name: string) {
    const h = parseHeader(buf);
    this.header = h;
    const [nx, ny, nz, nt] = h.dims;
    // voxel size along each axis from the affine (column norms), z, y, x
    const col = (c: number) => Math.hypot(h.affine[c], h.affine[4 + c], h.affine[8 + c]) * 1000;
    const v0: [number, number, number] = [col(2), col(1), col(0)];
    const levels: ImageInfo["levels"] = [];
    let shape: [number, number, number] = [nz, ny, nx];
    for (let l = 0; ; l++) {
      levels.push({ shape: [...shape] as [number, number, number], voxelSize: v0.map((v, a) => (v * [nz, ny, nx][a]) / shape[a]) as [number, number, number] });
      if (Math.max(...shape) <= 64 || l >= 8) break;
      shape = shape.map((n) => Math.max(1, n >> 1)) as [number, number, number];
    }
    this.info = {
      format: "nifti",
      name,
      dtype: h.datatype === 2 ? "uint8" : h.datatype === 512 ? "uint16" : "float32",
      channels: Array.from({ length: nt }, (_, c) => ({ name: nt > 1 ? `Volume ${c}` : "Channel 0" })),
      levels,
      orientation: orientationOf(h.affine),
      metadata: { "NIfTI datatype": String(h.datatype) },
      affine: h.affine,
    };
  }

  static async fromFile(file: File): Promise<NiftiReader> {
    return new NiftiReader(await gunzip(await file.arrayBuffer()), file.name);
  }

  private level(channel: number, level: number) {
    let p = this.pyramids.get(channel);
    if (!p) {
      const [nx, ny, nz] = this.header.dims;
      p = [{ data: voxels(this.buf, this.header, channel), shape: [nz, ny, nx] }];
      this.pyramids.set(channel, p);
    }
    while (p.length <= level) p.push(halve(p[p.length - 1].data, p[p.length - 1].shape));
    return p[level];
  }

  async read(plan: ReadPlan, channel: number, progress: Progress): Promise<Volume> {
    const { data, shape } = this.level(channel, plan.level);
    const [nz, ny, nx] = shape;
    const [sz, sy, sx] = plan.step;
    const [oz, oy, ox] = plan.shape;
    const out = new (data.constructor as new (n: number) => Voxels)(oz * oy * ox);
    for (let z = 0, zi = 0; z < nz && zi < oz; z += sz, zi++) {
      for (let y = 0, yi = 0; y < ny && yi < oy; y += sy, yi++)
        for (let x = 0, xi = 0; x < nx && xi < ox; x += sx, xi++) out[(zi * oy + yi) * ox + xi] = data[(z * ny + y) * nx + x];
      progress((z + 1) / nz);
    }
    return { shape: plan.shape, voxelSize: plan.voxelSize, data: out };
  }

  async readBox(box: Box, channel: number): Promise<Volume> {
    const { data, shape } = this.level(channel, box.level);
    const [, ny, nx] = shape;
    const s = box.stop.map((v, a) => v - box.start[a]) as [number, number, number];
    const out = new (data.constructor as new (n: number) => Voxels)(s[0] * s[1] * s[2]);
    for (let z = 0; z < s[0]; z++)
      for (let y = 0; y < s[1]; y++) {
        const src = ((box.start[0] + z) * ny + box.start[1] + y) * nx + box.start[2];
        out.set(data.subarray(src, src + s[2]), (z * s[1] + y) * s[2]);
      }
    return { shape: s, voxelSize: this.info.levels[box.level].voxelSize, data: out };
  }

  chunks(): [number, number, number] {
    return [32, 128, 128];
  }

  close() {
    this.pyramids.clear();
  }
}
