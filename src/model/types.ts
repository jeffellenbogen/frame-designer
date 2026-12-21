export type WallId = 'main' | 'left' | 'right';
export type ProjectMode = 'room' | 'wall' | 'frame';
export interface Size { width: number; height: number }
/** Decimal places each inch value was typed with, by field key ("art.width"); fields not listed show fractions. */
export type TypedPlaces = Record<string, number>;
export interface FrameSpec {
  id: string; name: string;
  /** ratio: the image's width ÷ height, set on upload; keepRatio: Width and Height follow it. */
  art: { width: number; height: number; thickness: number; imageKey: string | null; ratio?: number; keepRatio?: boolean };
  mat: { enabled: boolean; reveal: number; revealBottom: number; overlap: number; thickness: number; color: string };
  glass: { enabled: boolean; thickness: number };
  backing: { thickness: number };
  moulding: { faceWidth: number; depth: number; rabbetWidth: number; rabbetDepth: number | null; woodTone: string };
  clearance: number;
  placement: { wall: WallId; x: number; y: number };
  typed?: TypedPlaces;
}
export interface Warning { level: 'error' | 'warn'; code: string; message: string }
export interface FrameDims {
  matWindow: Size | null; sight: Size; rabbetOpening: Size; package: Size; outer: Size;
  stack: number; rabbetDepth: number; frontLip: number;
  matWindowOffset: { left: number; right: number; top: number; bottom: number } | null;
  layers: { glass: number | null; mat: number | null; art: number; backing: number };
  warnings: Warning[];
}
export type Nominal = '4/4' | '5/4' | '6/4' | '8/4' | 'custom';
export interface Board { id: string; label: string; nominal: Nominal; roughThickness: number; width: number; length: number; count: number; typed?: TypedPlaces }
export interface ShopAllowances { thickness: number; widthPerStrip: number; ripKerf: number; length: number; sawKerf: number; endTrim: number }
export type OrientationPref = 'auto' | 'face' | 'edge';
export interface Project {
  schemaVersion: 2; id: string; name: string; mode: ProjectMode; createdAt: string; updatedAt: string;
  wall: { width: number; height: number; color: string };
  frames: FrameSpec[]; selectedFrameId: string | null;
  boards: Board[]; allowances: ShopAllowances; sticks: 1 | 2; orientation: OrientationPref;
  room: RoomSetup | null;
  typed?: TypedPlaces;
}
export interface Pt { x: number; y: number }
export type Segment = [Pt, Pt];
export type RoomLineId = 'leftCeiling' | 'leftFloor' | 'rightCeiling' | 'rightFloor';
export interface RoomSetup {
  photo: { key: string; width: number; height: number }; // stored photo's pixel size
  wallHeight: number; leftWidth: number; rightWidth: number; // inches
  focal35: number | null;                                     // 35 mm-equivalent mm
  lines: Partial<Record<RoomLineId, Segment>>;
  mask: string | null;                                        // photo-store key of the occlusion mask PNG
  typed?: TypedPlaces;
}
