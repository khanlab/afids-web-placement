"""Checks of the AFIDs demo outputs (scripts/afids-demo-smoke.mjs) against a ground truth.

- start error: where each AFID's view starts (the template point mapped by the
  page's affine alignment) against the ground truth, in mm;
- round trip: the ground truth imported as placements and exported again as
  .fcsv (scanner RAS from the NIfTI header) against the ground truth.

    python scripts/afids_demo_compare.py T1w.nii.gz groundtruth.fcsv protocol.json outdir
"""

import glob
import json
import sys

import nibabel as nib
import numpy as np

t1_path, gt_path, proto_path, outdir = sys.argv[1:5]
A = nib.load(t1_path).affine


def read_fcsv(path):
    out = {}
    for line in open(path):
        if line.startswith("#") or not line.strip():
            continue
        f = line.rstrip("\n").split(",")
        out[f[11]] = np.array([float(f[1]), float(f[2]), float(f[3])])
    return out


gt = {f"AFID{int(k):02d}" if k.isdigit() else k: v for k, v in read_fcsv(gt_path).items()}
proto = {l["id"]: l for l in json.load(open(proto_path))["landmarks"]}
al = json.load(open(glob.glob(f"{outdir}/*_xfm.json")[0]))
tpl2idx0 = np.array(al["tpl2idx0"]).reshape(4, 4)

start = {k: (A @ tpl2idx0 @ np.r_[proto[k]["template_mm"], 1])[:3] for k in proto}
err = np.array([np.linalg.norm(start[k] - gt[k]) for k in sorted(gt)])
print(f"start error (affine alignment, template point vs ground truth): median {np.median(err):.1f} mm, "
      f"90 % {np.percentile(err, 90):.1f} mm, max {err.max():.1f} mm over {len(err)} AFIDs")
worst = sorted(gt, key=lambda k: -np.linalg.norm(start[k] - gt[k]))[:3]
print("  largest:", ", ".join(f"{k} {proto[k]['name']} {np.linalg.norm(start[k] - gt[k]):.1f} mm" for k in worst))

exp = read_fcsv(glob.glob(f"{outdir}/*_landmarks.fcsv")[0])
rt = np.array([np.linalg.norm(exp[k] - gt[k]) for k in sorted(gt)])
print(f"round trip (import, export .fcsv): max {rt.max() * 1000:.1f} um over {len(rt)} AFIDs")
