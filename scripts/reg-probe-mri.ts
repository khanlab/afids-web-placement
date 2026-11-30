// Runs the in-browser affine registration in Node on a T1w and scores it with AFIDs:
// each template AFID mapped by the affine against the subject's ground truth.
//   npx tsx scripts/reg-probe-mri.ts sub_T1w.nii.gz sub_groundtruth.fcsv tpl_groundtruth.fcsv
import { readFileSync } from "node:fs";
import { apply, registerAffine, type Grid } from "../src/registration/affine";
import { gunzip, parseNifti } from "../src/registration/nifti";

const [t1, gtSub, gtTpl] = process.argv.slice(2);
const load = async (p: string) => {
  const b = readFileSync(p);
  const n = parseNifti(await gunzip(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer));
  return { dims: n.dims, data: n.data, vox2world: n.affine } as Grid;
};
const fcsv = (p: string) => {
  const out: Record<string, number[]> = {};
  for (const l of readFileSync(p, "utf8").split("\n")) {
    if (!l.trim() || l.startsWith("#")) continue;
    const f = l.split(",");
    out[f[11]] = [Number(f[1]), Number(f[2]), Number(f[3])];
  }
  return out;
};
const T = "public/templates/MNI152NLin2009cAsym/tpl-MNI152NLin2009cAsym_res-02_";
const [sub, tpl, mask, head] = await Promise.all([load(t1), load(T + "T1w.nii.gz"), load(T + "desc-brain_mask.nii.gz"), load(T + "desc-head_mask.nii.gz")]);
const a = fcsv(gtSub);
const b = fcsv(gtTpl);
const t0 = performance.now();
const r = registerAffine(tpl, mask, sub, { resMm: [4, 2], headMask: head, linearMask: true, log: (m) => console.log("  " + m) });
const e = Object.keys(b).map((k) => Math.hypot(...apply(r.T, b[k]).map((v, i) => v - a[k][i]))).sort((x, y) => x - y);
console.log(`${((performance.now() - t0) / 1000).toFixed(1)} s; start error median ${e[e.length >> 1].toFixed(1)} mm, max ${e[e.length - 1].toFixed(1)} mm; overlap ${r.overlap.toFixed(2)}`);
if (process.env.OUT) (await import("node:fs")).writeFileSync(process.env.OUT, JSON.stringify({ T: r.T }));
