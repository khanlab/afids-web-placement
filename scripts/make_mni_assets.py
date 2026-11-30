"""Small MNI152NLin2009cAsym files for the in-browser alignment (public/templates/).

From TemplateFlow's res-02 (2 mm) T1w and brain mask:
- T1w as uint8 (1-99.5 % window inside the head),
- brain mask,
- head mask: T1w above 10 % of its brain median, closed and filled (the subject's
  automatic mask is a head mask, so the mask stage matches heads, not brains).

    python scripts/make_mni_assets.py T1w_res-02.nii.gz brainmask_res-02.nii.gz outdir
"""

import sys
from pathlib import Path

import nibabel as nib
import numpy as np
from scipy import ndimage as ndi

t1_path, mask_path, out = sys.argv[1:4]
out = Path(out)
t1 = nib.load(t1_path)
d = np.asarray(t1.dataobj, np.float32)
brain = np.asarray(nib.load(mask_path).dataobj) > 0.5
thr = 0.1 * np.median(d[brain])
head = ndi.binary_closing(d > thr, iterations=3)
head = ndi.binary_fill_holes(head)
lab, n = ndi.label(head)
head = lab == (np.argmax(np.bincount(lab.ravel())[1:]) + 1)
lo, hi = np.percentile(d[head], [1, 99.5])
u8 = np.clip((d - lo) / (hi - lo) * 255, 0, 255).astype(np.uint8)


def save(arr, name):
    img = nib.Nifti1Image(arr.astype(np.uint8), t1.affine)
    img.set_sform(t1.affine, code=1)
    img.set_qform(t1.affine, code=1)
    nib.save(img, out / name)
    print(name, arr.shape, f"{(out / name).stat().st_size / 1e3:.0f} kB")


save(u8, "tpl-MNI152NLin2009cAsym_res-02_T1w.nii.gz")
save(brain, "tpl-MNI152NLin2009cAsym_res-02_desc-brain_mask.nii.gz")
save(head, "tpl-MNI152NLin2009cAsym_res-02_desc-head_mask.nii.gz")
