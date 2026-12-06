import type { FrameSpec, Nominal, Project, ProjectMode, ShopAllowances } from './types';

export const NOMINAL_THICKNESS: Record<Exclude<Nominal, 'custom'>, number> = {
  '4/4': 1.0,
  '5/4': 1.25,
  '6/4': 1.5,
  '8/4': 2.0,
};

/** Extra depth added to the stack when the rabbet depth is automatic. */
export const RABBET_AUTO_EXTRA = 0.125;
/** Front lip thinner than this triggers a warning. */
export const THIN_LIP = 0.25;

export interface Preset<T> { label: string; value: T }

export const MAT_THICKNESS: Preset<number>[] = [
  { label: '4-ply (0.055")', value: 0.055 },
  { label: '8-ply (0.11")', value: 0.11 },
];
export const GLASS_THICKNESS: Preset<number>[] = [
  { label: 'Standard glass (0.09")', value: 0.09 },
  { label: 'Acrylic 1/8" (0.125")', value: 0.125 },
  { label: 'Thin acrylic (0.06")', value: 0.06 },
];
export const BACKING_THICKNESS: Preset<number>[] = [
  { label: '1/8" hardboard (0.125")', value: 0.125 },
  { label: '3/16" foam core (0.1875")', value: 0.1875 },
  { label: '1/4" plywood (0.25")', value: 0.25 },
];
export const WOOD_TONES: Preset<string>[] = [
  { label: 'Walnut', value: '#5b3a29' },
  { label: 'White oak', value: '#c8a574' },
  { label: 'Maple', value: '#e0c9a0' },
  { label: 'Cherry', value: '#8a4b32' },
  { label: 'Ebonized', value: '#1f1b18' },
  { label: 'White', value: '#f2f0ec' },
];
export const MAT_COLORS: Preset<string>[] = [
  { label: 'Bright white', value: '#f7f5ef' },
  { label: 'Off-white', value: '#ebe5d6' },
  { label: 'Cream', value: '#e6d9bd' },
  { label: 'Light gray', value: '#c9c7c2' },
  { label: 'Black', value: '#1c1c1c' },
];

export function defaultAllowances(): ShopAllowances {
  return { thickness: 0.25, widthPerStrip: 0.25, ripKerf: 0.125, length: 6, sawKerf: 0.125, endTrim: 1 };
}

export function defaultFrame(): FrameSpec {
  return {
    id: crypto.randomUUID(),
    name: 'Frame 1',
    art: { width: 16, height: 20, thickness: 0.01, imageDataUrl: null },
    mat: { enabled: true, reveal: 2.5, revealBottom: 2.5, overlap: 0.125, thickness: 0.055, color: MAT_COLORS[0].value },
    glass: { enabled: true, thickness: 0.09 },
    backing: { thickness: 0.1875 },
    moulding: { faceWidth: 1.5, depth: 0.75, rabbetWidth: 0.375, rabbetDepth: null, woodTone: WOOD_TONES[0].value },
    clearance: 0.0625,
    placement: { wall: 'main', x: 60, y: 57 },
  };
}

export function defaultProject(mode: ProjectMode): Project {
  const now = new Date().toISOString();
  const frame = defaultFrame();
  return {
    schemaVersion: 1,
    id: crypto.randomUUID(),
    name: 'Untitled project',
    mode,
    createdAt: now,
    updatedAt: now,
    wall: { width: 120, height: 96, color: '#ece8e1' },
    frames: [frame],
    selectedFrameId: frame.id,
    boards: [],
    allowances: defaultAllowances(),
    sticks: 1,
    orientation: 'auto',
    room: null,
  };
}
