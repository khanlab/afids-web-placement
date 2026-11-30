/**
 * 3D Slicer markups (.mrk.json, .fcsv) in and out of the page:
 * - markups placed on a template become a template protocol (one point per
 *   landmark; one file per point is fine, as the fTRE set was made);
 * - markups placed on a subject image (e.g. SPIMquant's level-5 NIfTI) become the
 *   placements of a session, through the reference image they were placed on.
 *
 * Names are normalised as spimquant-fiducials import_markups.py does: a
 * "Template_", "Template_SPIM_", "SPIM_" or "MRI_" prefix and a trailing "-<n>"
 * are dropped.
 */
import { apply, inv, type M4 } from "../registration/affine";
import type { V3 } from "./geometry";
import type { Landmark, Placement, Protocol } from "./protocol";

export interface MarkupPoint {
  label: string;
  /** RAS mm, null when the point is not defined (positionStatus) */
  ras: V3 | null;
  description: string;
  /** file it came from */
  file: string;
}

const PREFIX = /^(Template_SPIM_|Template_|SPIM_|MRI_)/;
const SUFFIX = /-\d+$/;
export const normName = (s: string) => s.trim().replace(PREFIX, "").replace(SUFFIX, "");

/** AFIDs files label their points 1..32 and name them in the description: id AFID01..AFID32. */
export const afidsId = (label: string) => (/^\d+$/.test(label.trim()) ? `AFID${label.trim().padStart(2, "0")}` : null);
export const AFIDS_PROTOCOL_URL = "https://afids.github.io/afids-protocol/afids_protocol/human_protocol/";
const sideOf = (desc: string) => (/^(R|right)\b/i.test(desc.trim()) ? "R" : /^(L|left)\b/i.test(desc.trim()) ? "L" : "");

export const isMarkupsName = (name: string) => /\.(mrk\.json|fcsv)$/i.test(name);

/** Is this JSON text a Slicer markups file (rather than a protocol)? */
export function looksLikeMarkups(text: string): boolean {
  try {
    const j = JSON.parse(text);
    return Array.isArray(j?.markups);
  } catch {
    return false;
  }
}

export function parseMarkups(text: string, file: string): MarkupPoint[] {
  if (/\.fcsv$/i.test(file) || /^#\s*Markups fiducial/m.test(text.slice(0, 200))) return parseFcsv(text, file);
  const j = JSON.parse(text);
  const out: MarkupPoint[] = [];
  for (const mk of j.markups ?? []) {
    const cs = String(mk.coordinateSystem ?? "LPS").toUpperCase();
    if (cs !== "LPS" && cs !== "RAS") throw new Error(`${file}: coordinate system ${cs}`);
    const units = String(mk.coordinateUnits ?? "mm");
    if (units !== "mm") throw new Error(`${file}: coordinate units ${units}`);
    for (const cp of mk.controlPoints ?? []) {
      const st = cp.positionStatus ?? "defined";
      const p = cp.position as number[] | undefined;
      const ras: V3 | null = st === "defined" && p?.length === 3 ? (cs === "LPS" ? [-p[0] || 0, -p[1] || 0, p[2]] : [p[0], p[1], p[2]]) : null;
      out.push({ label: String(cp.label ?? ""), ras, description: String(cp.description ?? ""), file });
    }
  }
  return out;
}

function parseFcsv(text: string, file: string): MarkupPoint[] {
  let lps = false;
  let cols = ["id", "x", "y", "z", "ow", "ox", "oy", "oz", "vis", "sel", "lock", "label", "desc", "associatedNodeID"];
  const out: MarkupPoint[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    if (line.startsWith("#")) {
      const cs = line.match(/CoordinateSystem\s*=\s*(\S+)/i);
      if (cs) lps = cs[1] === "1" || cs[1].toUpperCase() === "LPS";
      const c = line.match(/columns\s*=\s*(.+)$/i);
      if (c) cols = c[1].split(",").map((s) => s.trim());
      continue;
    }
    const f = line.split(",");
    const g = (k: string) => f[cols.indexOf(k)] ?? "";
    const p = [Number(g("x")), Number(g("y")), Number(g("z"))];
    const ok = p.every(Number.isFinite);
    out.push({
      label: g("label"),
      ras: ok ? (lps ? [-p[0] || 0, -p[1] || 0, p[2]] : (p as V3)) : null,
      description: g("desc"),
      file,
    });
  }
  return out;
}

/** Name of a point: from its file when the file holds just that one point and asks for it. */
function pointNames(points: MarkupPoint[], namesFromFiles: boolean): string[] {
  const perFile = new Map<string, number>();
  for (const p of points) perFile.set(p.file, (perFile.get(p.file) ?? 0) + 1);
  const fromFile = (p: MarkupPoint) => normName(p.file.replace(/\.(mrk\.json|json|fcsv)$/i, ""));
  // a file of one point named after it: the file name, if asked for or the point has no label
  return points.map((p) =>
    perFile.get(p.file) === 1 && (namesFromFiles || !normName(p.label)) ? fromFile(p) : normName(p.label),
  );
}

export const hemiOf = (n: string) => (/(^|_)L(_|$)|^LH|^LV/.test(n) ? "L" : /(^|_)R(_|$)|^RH|^RV/.test(n) ? "R" : "");

/**
 * A template protocol from markups placed on the template. Points must be in the
 * template's world frame (RAS mm): the frame the .nii.gz header defines.
 */
export function markupsToProtocol(
  points: MarkupPoint[],
  opt: { id: string; template: string; templateImage?: string; namesFromFiles?: boolean },
): { protocol: Protocol; skipped: string[]; renamed: string[] } {
  const names = pointNames(points, opt.namesFromFiles ?? false);
  const skipped: string[] = [];
  const renamed: string[] = [];
  const seen = new Set<string>();
  const landmarks: Landmark[] = [];
  points.forEach((p, i) => {
    const afid = afidsId(p.label);
    const n = afid ?? (names[i] || `P${i + 1}`);
    if (!p.ras) {
      skipped.push(`${n} (not defined)`);
      return;
    }
    if (seen.has(n)) throw new Error(`duplicate landmark name ${n}`);
    if (p.label.trim() && p.label.trim() !== n && !afid) renamed.push(`${p.label.trim()} -> ${n}`);
    seen.add(n);
    if (afid) {
      const num = Number(p.label.trim());
      landmarks.push({
        id: afid,
        name: p.description.trim(),
        group: "afids",
        hemi: sideOf(p.description) || "mid",
        definition: `AFIDs fiducial ${num}: ${p.description.trim()}. Definition in the AFIDs human protocol: ${AFIDS_PROTOCOL_URL}`,
        template_mm: p.ras.map((v) => Math.round(v * 1e4) / 1e4) as V3,
        position0: [0, 0, 0],
        view: { kind: "ortho" },
        clicks: ["point"],
      });
      return;
    }
    landmarks.push({
      id: n,
      name: n.replace(/_/g, " "),
      group: "point3d",
      hemi: hemiOf(n),
      definition: p.description || `${n.replace(/_/g, " ")} (imported from 3D Slicer; definition to be written). Match the template thumbnail.`,
      template_mm: p.ras.map((v) => Math.round(v * 1e4) / 1e4) as V3,
      position0: [0, 0, 0],
      view: { kind: "ortho" },
      clicks: ["point"],
    });
  });
  return {
    protocol: {
      protocol: opt.id,
      version: 2,
      // not saved yet: the first saved revision is 1
      revision: 0,
      space: "template",
      template: opt.template,
      template_image: opt.templateImage,
      image: { name: "", orientation: "", channel: 0 },
      source: { kind: "3D Slicer markups", files: [...new Set(points.map((p) => p.file))] },
      // AFIDs: AC and PC, with the infracollicular sulcus and the genu of the corpus callosum for the midline
      ...(["AFID01", "AFID02", "AFID03", "AFID19"].every((id) => landmarks.some((l) => l.id === id))
        ? { acpc: { ac: "AFID01", pc: "AFID02", midline: ["AFID03", "AFID19"] } }
        : {}),
      landmarks,
    } as Protocol,
    skipped,
    renamed,
  };
}

/**
 * Level-0 voxel index (x, y, z) of a point given in the world frame of a
 * reference image whose voxels are level-0 voxels binned by `factor` (e.g.
 * SPIMquant's level-5 NIfTI): v = A^-1 world, i0 = f v + (f - 1) / 2, the
 * inverse of SPIMquant's landmark_lib.level0_to_world.
 */
export function refWorldToIdx0(refAffine: M4, factor: V3, ras: V3): V3 {
  const v = apply(inv(refAffine), ras);
  return v.map((x, a) => factor[a] * x + (factor[a] - 1) / 2) as V3;
}

/** Integer factor between level 0 and a reference image, per axis (x, y, z). */
export function refFactor(shape0xyz: V3, refDims: V3): V3 {
  return shape0xyz.map((n, a) => Math.max(1, Math.round(n / refDims[a]))) as V3;
}

/**
 * Placements of a session from markups placed on a reference image. Points
 * are matched to the protocol's landmarks by normalised name (or alias);
 * "<id>_<click>" fills one click of a multi-click landmark.
 */
export function markupsToPlacements(
  points: MarkupPoint[],
  proto: Protocol,
  toIdx0: (ras: V3) => V3,
  opt: { namesFromFiles?: boolean } = {},
): { placements: Record<string, Placement>; unmatched: string[]; matched: number } {
  const names = pointNames(points, opt.namesFromFiles ?? false);
  const byName = new Map<string, Landmark>();
  const exact = new Map<string, Landmark>();
  for (const l of proto.landmarks) {
    for (const k of [l.id, ...(l.aliases ?? [])]) {
      byName.set(k.toLowerCase(), l);
      exact.set(k, l);
    }
  }
  const placements: Record<string, Placement> = {};
  const unmatched: string[] = [];
  let matched = 0;
  const now = new Date().toISOString();
  points.forEach((p, i) => {
    // the label as it is first (an id may end in -<n>), then normalised
    const raw = afidsId(p.label) ?? p.label.trim();
    const n = exact.has(raw) ? raw : names[i];
    let l = exact.get(raw) ?? byName.get(n.toLowerCase());
    let click = l?.clicks[0];
    if (!l) {
      const m = n.match(/^(.*)_([^_]+)$/);
      const base = m && byName.get(m[1].toLowerCase());
      if (base && base.clicks.includes(m![2])) [l, click] = [base, m![2]];
    }
    if (!l || !click) {
      unmatched.push(n);
      return;
    }
    const pl = (placements[l.id] ??= { status: "placed", clicks: [], note: "imported from 3D Slicer", seconds: 0, updated: now });
    pl.clicks = pl.clicks.filter((c) => c.label !== click);
    pl.clicks.push({ label: click, position0: p.ras ? (toIdx0(p.ras).map((v) => Math.round(v * 100) / 100) as V3) : null });
    pl.clicks.sort((a, b) => l!.clicks.indexOf(a.label) - l!.clicks.indexOf(b.label));
    if (l.clicks.length === 1 && !p.ras) {
      pl.status = "absent";
      pl.clicks = [];
    }
    matched++;
  });
  return { placements, unmatched, matched };
}
