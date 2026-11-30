/**
 * Templates the page can align to an image, and the length scales that go with
 * each species (the page was written for mouse lightsheet: µm fields of view,
 * 0.1 mm nudges, 200/100 µm registration). Independent of the DOM.
 */
import type { ImageInfo } from "./readers/types";

export interface TemplateDef {
  name: string;
  label: string;
  species: "mouse" | "human";
  /** small copies for the in-browser alignment (public/templates/) */
  anat: string;
  /** brain mask: MI samples, outline, overlap */
  mask: string;
  /** head mask, if the subject's automatic mask will be a head (MRI): used by the mask stage */
  headMask?: string;
  /** subject mask by Otsu on linear intensity (MRI), not log intensity (fluorescence) */
  linearMask?: boolean;
  scales: Scales;
}

export interface Scales {
  /** registration resolutions, coarse and fine (mm) */
  regMm: [number, number];
  /** nudge steps, fine and with shift (mm) */
  nudgeMm: [number, number];
  /** field-of-view choices (µm) and the default */
  fovUm: number[];
  defaultFovUm: number;
  /** width of protocol thumbnails (µm) */
  thumbUm: number;
  /** lengths of the landmark views relative to mouse (µm defaults are multiplied by this) */
  factor: number;
}

export const MOUSE: Scales = {
  regMm: [0.2, 0.1],
  nudgeMm: [0.1, 0.5],
  fovUm: [400, 800, 1600, 3200, 6400],
  defaultFovUm: 1600,
  thumbUm: 2000,
  factor: 1,
};

export const HUMAN: Scales = {
  regMm: [4, 2],
  nudgeMm: [1, 5],
  fovUm: [10000, 20000, 40000, 80000, 160000],
  defaultFovUm: 40000,
  thumbUm: 40000,
  factor: 25,
};

const url = (p: string) => (typeof location === "undefined" ? p : new URL(p, location.href).href);

export const TEMPLATES: Record<string, TemplateDef> = {
  ABAv3: {
    name: "ABAv3",
    label: "ABAv3 (mouse, Allen CCFv3)",
    species: "mouse",
    anat: url("templates/ABAv3/tpl-ABAv3_res-100um_anat.nii.gz"),
    mask: url("templates/ABAv3/tpl-ABAv3_res-100um_desc-brain_mask.nii.gz"),
    scales: MOUSE,
  },
  MNI152NLin2009cAsym: {
    name: "MNI152NLin2009cAsym",
    label: "MNI152NLin2009cAsym (human)",
    species: "human",
    anat: url("templates/MNI152NLin2009cAsym/tpl-MNI152NLin2009cAsym_res-02_T1w.nii.gz"),
    mask: url("templates/MNI152NLin2009cAsym/tpl-MNI152NLin2009cAsym_res-02_desc-brain_mask.nii.gz"),
    headMask: url("templates/MNI152NLin2009cAsym/tpl-MNI152NLin2009cAsym_res-02_desc-head_mask.nii.gz"),
    linearMask: true,
    scales: HUMAN,
  },
};

export const DEFAULT_TEMPLATE = "ABAv3";

/** Smallest level-0 voxel size (µm). */
const minVoxel = (info: ImageInfo) => Math.min(...info.levels[0].voxelSize);

/**
 * The template to align to an image: the one a loaded protocol names, else the
 * one in a tpl-<name>_ file name, else by voxel size (MRI voxels are ~1 mm,
 * lightsheet voxels a few µm).
 */
export function guessTemplate(info: ImageInfo | null, imageName: string, protocolTemplate?: string): string {
  if (protocolTemplate && TEMPLATES[protocolTemplate]) return protocolTemplate;
  const m = imageName.match(/^tpl-([A-Za-z0-9]+)_/);
  if (m && TEMPLATES[m[1]]) return m[1];
  if (info && minVoxel(info) >= 300) return "MNI152NLin2009cAsym";
  return DEFAULT_TEMPLATE;
}

/** Scales for an image and protocol template: the template's, else by voxel size. */
export function scalesFor(template: string | undefined, info: ImageInfo | null): Scales {
  if (template && TEMPLATES[template]) return TEMPLATES[template].scales;
  return info && minVoxel(info) >= 300 ? HUMAN : MOUSE;
}
