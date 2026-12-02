import { describe, expect, it } from "vitest";
import { apply, inv, type M4 } from "../registration/affine";
import { NiftiReader, halve, orientationOf, parseHeader } from "../readers/nifti";
import { diffProtocols, finalize, makeDraft, physVecToTpl, protocolFileName } from "./edit";
import { idx0ToWorld, tplVecToPhys, type Alignment } from "./frames";
import { fcsvText, markupsJson, parseProtocol, worldPoints, type Protocol, type Session } from "./protocol";
import { markupsToPlacements, markupsToProtocol, normName, parseMarkups, refFactor, refWorldToIdx0 } from "./slicer";

/** A NIfTI-1 file: uint16 data x fastest, sform affine. */
function nifti(dims: [number, number, number], affine: number[], fill: (x: number, y: number, z: number) => number): ArrayBuffer {
  const n = dims[0] * dims[1] * dims[2];
  const buf = new ArrayBuffer(352 + 2 * n);
  const dv = new DataView(buf);
  dv.setInt32(0, 348, true);
  [3, ...dims, 1, 1, 1, 1].forEach((d, i) => dv.setInt16(40 + 2 * i, d, true));
  dv.setInt16(70, 512, true);
  dv.setInt16(72, 16, true);
  [1, ...[0, 1, 2].map((c) => Math.hypot(affine[c], affine[4 + c], affine[8 + c]))].forEach((v, i) => dv.setFloat32(76 + 4 * i, v, true));
  dv.setFloat32(108, 352, true);
  dv.setFloat32(112, 1, true);
  dv.setInt16(254, 1, true);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) dv.setFloat32(280 + 16 * r + 4 * c, affine[4 * r + c], true);
  let i = 0;
  for (let z = 0; z < dims[2]; z++) for (let y = 0; y < dims[1]; y++) for (let x = 0; x < dims[0]; x++) dv.setUint16(352 + 2 * i++, fill(x, y, z), true);
  return buf;
}

// ABAv3-like: x -> L (RAS flipped), y -> S? keep simple: LIP-ish signs at 25 um
const A: M4 = [-0.025, 0, 0, 5.7, 0, 0, 0.025, -5.0, 0, -0.025, 0, 3.9, 0, 0, 0, 1];

describe("NIfTI reader", () => {
  const buf = nifti([8, 6, 4], A, (x, y, z) => x + 10 * y + 100 * z);
  it("reads the header: dims, sform, orientation, voxel size", () => {
    const h = parseHeader(buf);
    expect(h.dims).toEqual([8, 6, 4, 1]);
    expect(h.affine.map((v) => +v.toFixed(4))).toEqual(A);
    expect(orientationOf(h.affine)).toBe("LIA");
    const r = new NiftiReader(buf, "tpl-X_anat.nii");
    expect(r.info.format).toBe("nifti");
    expect(r.info.levels[0].shape).toEqual([4, 6, 8]);
    expect(r.info.levels[0].voxelSize.map((v) => +v.toFixed(3))).toEqual([25, 25, 25]);
  });
  it("reads boxes in z, y, x order", async () => {
    const r = new NiftiReader(buf, "t.nii");
    const v = await r.readBox({ level: 0, start: [1, 2, 3], stop: [2, 4, 5] }, 0);
    expect(Array.from(v.data)).toEqual([123, 124, 133, 134]);
  });
  it("halves with block means and floor sizes", () => {
    const { data, shape } = halve(Uint16Array.from([0, 2, 4, 6, 8]), [1, 1, 5]);
    expect(shape).toEqual([1, 1, 2]);
    expect(Array.from(data)).toEqual([1, 5]);
  });
});

describe("header alignment", () => {
  it("maps template mm to voxel indices exactly and keeps view vectors", () => {
    const o = orientationOf(A);
    const v0: [number, number, number] = [25, 25, 25];
    const toWorld = idx0ToWorld(o, v0);
    const inv = (m: M4) => {
      // affine inverse of a signed permutation with scale
      const out = new Array(16).fill(0) as M4;
      for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) if (m[4 * r + c]) out[4 * c + r] = 1 / m[4 * r + c];
      for (let r = 0; r < 3; r++) out[4 * r + 3] = -(out[4 * r] * m[3] + out[4 * r + 1] * m[7] + out[4 * r + 2] * m[11]);
      out[15] = 1;
      return out;
    };
    const T = mul(toWorld, inv(A));
    const al: Alignment = {
      template: "X", image: "t", orientation: o, voxel0_um_xyz: v0, tpl2world: T, tpl2idx0: inv(A), method: "header", nudges: [], created: "",
    };
    const p = apply(A, [3, 2, 1]);
    expect(apply(al.tpl2idx0, p).map((v) => +v.toFixed(6))).toEqual([3, 2, 1]);
    for (const v of [[1, 0, 0], [0, 1, 0], [0, 0.6, 0.8]]) {
      const back = physVecToTpl(al, tplVecToPhys(al, v));
      back.forEach((x, i) => expect(x).toBeCloseTo(v[i], 6));
    }
  });
});

const mul = (a: M4, b: M4): M4 => {
  const m = new Array(16).fill(0) as M4;
  for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) for (let k = 0; k < 4; k++) m[4 * r + c] += a[4 * r + k] * b[4 * k + c];
  return m;
};

const parent: Protocol = parseProtocol(JSON.stringify({
  protocol: "demo", version: 2, revision: 3, space: "template", template: "ABAv3",
  changes: [{ revision: 3, date: "2026-01-01", author: "x", edits: ["added a"] }],
  landmarks: [
    { id: "a", name: "A", group: "point3d", definition: "d", template_mm: [0, 0, 0], view: { kind: "ortho" }, clicks: ["point"] },
    { id: "b", name: "B", group: "point3d", definition: "d", template_mm: [1, 1, 1], view: { kind: "ortho" }, clicks: ["point"] },
    { id: "c", name: "C", group: "point3d", definition: "d", template_mm: [2, 2, 2], view: { kind: "ortho" }, clicks: ["point"] },
  ],
}));

describe("protocol revisions", () => {
  it("logs moves, renames, removals and additions; keeps old ids as aliases", () => {
    const d = makeDraft(parent);
    d.landmarks[0].template_mm = [0.1, 0, 0];
    d.landmarks[0].template_mm = [0.2, 0, 0]; // moved twice: one entry
    d.landmarks[1].id = "b2";
    d.landmarks.splice(2, 1);
    d.landmarks.push({ id: "n", name: "N", group: "point3d", definition: "", template_mm: [3, 3, 3], position0: [0, 0, 0], view: { kind: "ortho" }, clicks: ["point"] });
    const edits = diffProtocols(parent, d);
    expect(edits).toEqual([
      "moved a by 200 µm to (0.200, 0.000, 0.000) mm",
      "renamed b to b2",
      "added n at (3.000, 3.000, 3.000) mm",
      "removed c",
    ]);
    const { protocol } = finalize(parent, "abc", d, { id: "demo", author: "ak", templateImage: "tpl-ABAv3_anat.nii.gz", templateSha256: "f00", date: "2026-11-29" });
    expect(protocol.revision).toBe(4);
    expect(protocol.derived_from).toEqual({ protocol: "demo", revision: 3, sha256: "abc" });
    expect(protocol.changes!.map((c) => c.revision)).toEqual([3, 4]);
    expect(protocol.landmarks.find((l) => l.id === "b2")!.aliases).toEqual(["b"]);
    expect(JSON.stringify(protocol)).not.toMatch(/"_from"|"position0"/);
    expect(protocol.template_sha256).toBe("f00");
    expect(protocolFileName(protocol)).toBe("tpl-ABAv3_desc-demo_landmarks.json");
  });
  it("a new id starts a new line at revision 1, derived from the parent", () => {
    const { protocol } = finalize(parent, undefined, makeDraft(parent), { id: "demo-small", author: "ak" });
    expect(protocol.revision).toBe(1);
    expect(protocol.changes).toHaveLength(1);
    expect(protocol.derived_from!.protocol).toBe("demo");
  });
});

describe("3D Slicer markups", () => {
  const mrk = (cs: string, pts: [string, number[], string?][]) =>
    JSON.stringify({ markups: [{ type: "Fiducial", coordinateSystem: cs, controlPoints: pts.map(([label, position, st]) => ({ label, position, positionStatus: st ?? "defined" })) }] });
  it("normalises names as import_markups.py", () => {
    expect(normName("Template_SPIM_AC-1")).toBe("AC");
    expect(normName("MRI_L_LV")).toBe("L_LV");
  });
  it("reads LPS and RAS, and undefined points", () => {
    const p = parseMarkups(mrk("LPS", [["Template_AC-1", [1, 2, 3]], ["x", [0, 0, 0], "missing"]]), "a.mrk.json");
    expect(p[0].ras).toEqual([-1, -2, 3]);
    expect(p[1].ras).toBeNull();
    expect(parseMarkups(mrk("RAS", [["a", [1, 2, 3]]]), "b.mrk.json")[0].ras).toEqual([1, 2, 3]);
  });
  it("reads .fcsv", () => {
    const t = "# Markups fiducial file version = 4.11\n# CoordinateSystem = LPS\n# columns = id,x,y,z,ow,ox,oy,oz,vis,sel,lock,label,desc,associatedNodeID\n" +
      "vtkMRMLMarkupsFiducialNode_1,1,2,3,0,0,0,1,1,1,0,R_HC,hippocampus,\n";
    const p = parseMarkups(t, "x.fcsv");
    expect(p[0]).toMatchObject({ label: "R_HC", ras: [-1, -2, 3], description: "hippocampus" });
  });
  it("makes a template protocol, one file per point", () => {
    const files = [parseMarkups(mrk("LPS", [["F-1", [1, 0, 0]]]), "Template_AC.mrk.json"), parseMarkups(mrk("LPS", [["L_HC", [0, 1, 0]]]), "x.mrk.json")].flat();
    const { protocol } = markupsToProtocol(files, { id: "fTRE", template: "ABAv3", namesFromFiles: true });
    expect(protocol.landmarks.map((l) => [l.id, l.hemi, l.template_mm])).toEqual([["AC", "", [-1, 0, 0]], ["x", "", [0, -1, 0]]]);
    expect(parseProtocol(JSON.stringify(protocol)).space).toBe("template");
    expect(protocol.revision).toBe(0);
  });
  it("preserves imported template precision for both named and numbered landmarks", () => {
    const pts = parseMarkups(mrk("LPS", [["AC", [1.123456789, -2.987654321, 3.000000001]], ["1", [4.123456789, 5.987654321, -6.000000001]]]), "template.mrk.json");
    const { protocol } = markupsToProtocol(pts, { id: "p", template: "t" });
    const saved = finalize(protocol, undefined, makeDraft(protocol), { id: "p", author: "a" }).protocol;
    expect(saved.landmarks.map((l) => l.template_mm)).toEqual(pts.map((p) => p.ras));
    const out = saved.landmarks.map((l) => ({ label: l.id, ras: l.template_mm! }));
    for (const [text, name] of [[markupsJson(out), "out.mrk.json"], [fcsvText(out), "out.fcsv"]]) {
      expect(parseMarkups(text, name).map((p) => p.ras)).toEqual(pts.map((p) => p.ras));
    }
  });
  it("round trips imported placements through both Slicer formats without decimal truncation", () => {
    const proto = parseProtocol(JSON.stringify({
      protocol: "p", version: 1, image: { name: "s", orientation: "RAS", channel: 0 },
      landmarks: [{ id: "AC", name: "", group: "", definition: "", position0: [0, 0, 0], view: { kind: "ortho" }, clicks: ["point"] }],
    }));
    const pos: [number, number, number] = [12.123456789123, -3.987654321987, 0.000000123456];
    const pts = parseMarkups(mrk("RAS", [["AC", pos]]), "in.mrk.json");
    const affine: M4 = [0.8, 0.1, 0, 10, 0, 1.2, 0.2, -4, 0, 0, 2.5, 1, 0, 0, 0, 1];
    const { placements } = markupsToPlacements(pts, proto, (ras) => apply(inv(affine), ras));
    expect(placements.AC.clicks[0].position0).toEqual(apply(inv(affine), pos));
    const session: Session = { protocol: "p", image: "s", rater: "a", session: "1", started: "", placements };
    const world = worldPoints(proto, session, (p) => apply(affine, p));
    for (const [text, name] of [[markupsJson(world), "out.mrk.json"], [fcsvText(world), "out.fcsv"]]) {
      const actual = parseMarkups(text, name)[0].ras!;
      expect(actual).toEqual(world[0].ras);
      actual.forEach((v, i) => expect(Math.abs(v - pos[i])).toBeLessThan(1e-14));
    }
  });
  it("maps reference-image points to level-0 voxels (inverse of SPIMquant level0_to_world)", () => {
    // level-5 reference: 32x binned, 64 um voxels, RAS
    const Aref: M4 = [0.064, 0, 0, 1, 0, 0.064, 0, 2, 0, 0, 0.064, 3, 0, 0, 0, 1];
    const f = refFactor([3200, 1600, 320], [100, 50, 10]);
    expect(f).toEqual([32, 32, 32]);
    const i0: [number, number, number] = [100.5, 640, 15.5];
    // forward as SPIMquant: v = (i0 + 0.5) / f - 0.5, world = A v
    const v = i0.map((x, a) => (x + 0.5) / f[a] - 0.5);
    const w = apply(Aref, v);
    refWorldToIdx0(Aref, f, w).forEach((x, a) => expect(x).toBeCloseTo(i0[a], 6));
  });
  it("matches placements by name and alias, and multi-click labels", () => {
    const proto = parseProtocol(JSON.stringify({
      protocol: "p", version: 1, image: { name: "s", orientation: "RAS", channel: 0 },
      landmarks: [
        { id: "AC", name: "", group: "", definition: "", position0: [0, 0, 0], view: { kind: "ortho" }, clicks: ["point"], aliases: ["ac_old"] },
        { id: "S1", name: "", group: "", definition: "", position0: [0, 0, 0], view: { kind: "ortho" }, clicks: ["pia", "L4", "WM"] },
      ],
    }));
    const pts = parseMarkups(mrk("RAS", [["SPIM_ac_old", [1, 2, 3]], ["S1_pia", [0, 0, 0]], ["S1_WM", [1, 1, 1]], ["other", [0, 0, 0]]]), "m.mrk.json");
    const r = markupsToPlacements(pts, proto, (ras) => ras.map((x) => 10 * x) as [number, number, number]);
    expect(r.placements.AC.clicks).toEqual([{ label: "point", position0: [10, 20, 30] }]);
    expect(r.placements.S1.clicks.map((c) => c.label)).toEqual(["pia", "WM"]);
    expect(r.unmatched).toEqual(["other"]);
  });
  it("reads AFIDs files: numbered labels, names in the description", () => {
    const t = "# Markups fiducial file version = 4.10\n# CoordinateSystem = 0\n# columns = id,x,y,z,ow,ox,oy,oz,vis,sel,lock,label,desc,associatedNodeID\n" +
      "1,-0.2,2.7,-4.9,0,0,0,1,1,1,1,1,AC\n6,10,-20,-5,0,0,0,1,1,1,1,6,Right Superior LMS\n23,-30,0,-20,0,0,0,1,1,1,1,23,L. Sup. AM Temporal Horn\n";
    const pts = parseMarkups(t, "tpl-MNI152NLin2009cAsym_res-01_desc-groundtruth_afids.fcsv");
    const { protocol, renamed } = markupsToProtocol(pts, { id: "afids", template: "MNI152NLin2009cAsym" });
    expect(protocol.landmarks.map((l) => [l.id, l.name, l.hemi])).toEqual([
      ["AFID01", "AC", "mid"], ["AFID06", "Right Superior LMS", "R"], ["AFID23", "L. Sup. AM Temporal Horn", "L"],
    ]);
    expect(renamed).toEqual([]);
    const subj = parseProtocol(JSON.stringify({ ...protocol, space: "subject", image: { name: "s", orientation: "RAS", channel: 0 },
      landmarks: protocol.landmarks.map((l) => ({ ...l, position0: [0, 0, 0] })) }));
    const r = markupsToPlacements(pts, subj, (ras) => ras);
    expect(Object.keys(r.placements)).toEqual(["AFID01", "AFID06", "AFID23"]);
  });
});
