// Starting positions after AC-PC: the template AFIDs mapped by the affine alignment
// against the AC-PC similarity (from the subject's AC, PC, ICS and genu), both
// against the subject's ground truth. Uses reg-probe-mri.ts' OUT files for the affine.
//   npx tsx scripts/acpc-probe.ts tpl_groundtruth.fcsv sub.fcsv T.json [...sub.fcsv T.json]
import { readFileSync } from "node:fs";
import { apply, type M4 } from "../src/registration/affine";
import { acpcFrame, acpcSimilarity, fitSimilarity } from "../src/landmarks/acpc";
import type { V3 } from "../src/landmarks/geometry";

const fcsv = (p: string) => {
  const out: Record<string, V3> = {};
  for (const l of readFileSync(p, "utf8").split("\n")) {
    if (!l.trim() || l.startsWith("#")) continue;
    const f = l.split(",");
    out[f[11]] = [Number(f[1]), Number(f[2]), Number(f[3])];
  }
  return out;
};
const [tplPath, ...rest] = process.argv.slice(2);
const tpl = fcsv(tplPath);
const frame = (g: Record<string, V3>) => acpcFrame(g["1"], g["2"], [g["3"], g["19"]]);
const med = (a: number[]) => a.sort((x, y) => x - y)[a.length >> 1];
for (let i = 0; i < rest.length; i += 2) {
  const gt = fcsv(rest[i]);
  const T = JSON.parse(readFileSync(rest[i + 1], "utf8")).T as M4;
  const sim = acpcSimilarity(frame(tpl), frame(gt));
  const others = Object.keys(tpl).filter((k) => !["1", "2", "3", "19"].includes(k));
  const err = (f: (p: V3) => V3) => others.map((k) => Math.hypot(...f(tpl[k]).map((v, j) => v - gt[k][j])));
  const ea = err((p) => apply(T, p));
  const es = err(sim);
  const anchors = ["1", "2", "3", "19"];
  const corr = fitSimilarity(anchors.map((k) => apply(T, tpl[k])), anchors.map((k) => gt[k]));
  const ec = err((p) => corr(apply(T, p)));
  console.log(`${rest[i].split("/").pop()!.slice(0, 7)}: affine median ${med(ea).toFixed(1)} mm (max ${Math.max(...ea).toFixed(1)}), ` +
    `AC-PC similarity median ${med(es).toFixed(1)} mm (max ${Math.max(...es).toFixed(1)}), ` +
    `affine + anchor fit median ${med(ec).toFixed(1)} mm (max ${Math.max(...ec).toFixed(1)})`);
}
