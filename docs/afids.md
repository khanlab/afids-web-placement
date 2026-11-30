# AFIDs in the browser (proof of concept)

Place the 32 anatomical fiducials (AFIDs) on a T1w MRI in the browser, with no
3D Slicer install. Nothing is uploaded: the image is read on your computer.

## Steps

1. **Open the T1w** (`.nii` or `.nii.gz`): drop it on the page or use "Choose file".
   The orientation comes from the NIfTI header. Check it and tick "I checked the
   orientation", then go to step 2.
2. **Align the template.** MNI152NLin2009cAsym is chosen for MRI (voxels of 0.3 mm or
   more). The automatic affine takes about 20 s. Check the outline (yellow: template
   brain; magenta: template edges). If needed, nudge it with the turn (5°), move
   (1 mm, shift 5 mm) and size buttons, then Accept. The alignment only places the
   starting views: a few mm off is fine.
3. **Load the protocol** with **AFIDs protocol**: the 32 AFIDs at the AFIDs ground
   truth on MNI152NLin2009cAsym. Enter your initials and Start.
4. **AC-PC first.** As in the AFIDs protocol, place AC (1), PC (2), the infracollicular
   sulcus (3) and the genu of the corpus callosum (19). Click the views to move the
   cursor and press **Space** to place. Once all four are placed, the views turn to
   AC-PC space:
   - A runs along the AC-PC line;
   - R is normal to the midline plane fitted to the four points;
   - S = R × A.

   This matches 3D Slicer's ACPC Transform with the AC-PC and midline lists. The
   image is not rewritten: each view is resampled in the AC-PC frame. The "views in
   AC-PC space" box switches back to the image axes.
5. **Place the other 28.** Each one starts at the template point mapped to the
   image. Once AC-PC is set, the starts are corrected by a similarity fit to every
   placement so far, so they improve as you go. Definitions are in the
   [AFIDs human protocol](https://afids.github.io/afids-protocol/afids_protocol/human_protocol/).
6. **Save.**
   - "Save placements (TSV)": `<image>_desc-<rater>_landmarks.tsv`, with voxel
     indices, and a JSON sidecar holding the AC-PC frame.
   - "Save for 3D Slicer":
     - `.fcsv` and `.mrk.json` in the NIfTI header's world (scanner RAS mm), so they
       line up with the image in Slicer and in AFIDs tools;
     - `<image>_space-ACPC_desc-<rater>_landmarks.fcsv`: the same points in AC-PC
       space (mm from the mid-commissural point).

Placements are kept in the browser. Points already placed in Slicer can be loaded
with "Import 3D Slicer markups"; AFIDs labels `1`…`32` match `AFID01`…`AFID32`.

## What was checked

All checks ran on six T1w scans from OpenNeuro
[ds004471](https://openneuro.org/datasets/ds004471) (LHSCPD, CC0), which come with
AFIDs ground truth.

- **Starting positions:** template AFIDs mapped by the automatic affine, against the
  ground truth. Median 2.1–4.0 mm per subject, with a maximum of 15 mm.
  `scripts/reg-probe-mri.ts` runs the same registration in Node.
- **AC-PC-corrected starts:** median 2.1–3.4 mm with the four AC-PC landmarks at
  the ground truth (`scripts/acpc-probe.ts`).
- **Round trip:** the ground truth imported as placements and exported as `.fcsv`
  matches within 0.01 mm (`scripts/afids-demo-smoke.mjs`, then
  `scripts/afids_demo_compare.py`).

## How it was made

- **Template:** a 2 mm MNI152NLin2009cAsym T1w, brain mask and head mask
  (`public/templates/MNI152NLin2009cAsym/`), made from TemplateFlow files by
  `scripts/make_mni_assets.py`. The copyright notice is in its `LICENSE`.
- **Registration:** the same in-browser affine as for mouse lightsheet, with every
  length scaled to 4 and 2 mm. Two MRI-specific changes:
  - the subject mask uses Otsu on linear intensity, not log intensity;
  - it tries two starts and keeps the better one: whole-head moments, and the skull
    vault (the top 100 mm), because scans differ most in how much neck and face
    they include.
- **Protocol:** `public/protocols/tpl-MNI152NLin2009cAsym_desc-afids_landmarks.json`
  was made in the page by `scripts/make-afids-protocol.mjs`:
  - it imports the AFIDs ground-truth `.fcsv` from
    [afids/tpl-MNI152NLin2009cAsym](https://github.com/afids/tpl-MNI152NLin2009cAsym);
  - it draws the thumbnails from the 1 mm template.

  The protocol links to the AFIDs definitions rather than copying them.

This repository is a copy of [mind-spim-qc](https://github.com/khanlab/mind-spim-qc)
(lightsheet QC and mouse landmarks), which still works here too.
