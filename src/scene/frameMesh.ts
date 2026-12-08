import * as THREE from 'three';
import type { FrameSpec, FrameDims } from '../model/types';

type Pt = [number, number];

/** Moulding cross-section as (u, z): u = inward distance from outer edge, z = 0 back .. depth front. CCW. */
export function mouldingProfile(faceWidth: number, depth: number, rabbetWidth: number, rabbetDepth: number): Pt[] {
  const F = faceWidth, D = depth, R = rabbetWidth, Rd = rabbetDepth;
  return [[0, 0], [F - R, 0], [F - R, Rd], [F, Rd], [F, D], [0, D]];
}

/** Mitered bar: x along length (centered), y = u inward, z = depth. Non-indexed, outward wound. */
export function buildMiteredBar(profile: Pt[], outerLength: number): THREE.BufferGeometry {
  const pos: number[] = [];
  const half = outerLength / 2;
  const v = (s: number, p: Pt): number[] => [s * (half - p[0]), p[0], p[1]];
  const tri = (a: number[], b: number[], c: number[]) => pos.push(...a, ...b, ...c);

  const n = profile.length;
  for (let i = 0; i < n; i++) {
    const a = profile[i], b = profile[(i + 1) % n];
    tri(v(-1, a), v(-1, b), v(1, b));
    tri(v(-1, a), v(1, b), v(1, a));
  }
  const contour = profile.map(p => new THREE.Vector2(p[0], p[1]));
  for (const t of THREE.ShapeUtils.triangulateShape(contour, [])) {
    let [i, j, k] = t;
    const area = (profile[j][0] - profile[i][0]) * (profile[k][1] - profile[i][1])
      - (profile[k][0] - profile[i][0]) * (profile[j][1] - profile[i][1]);
    if (area < 0) [j, k] = [k, j]; // make CCW in (u, z) => +x normal
    tri(v(1, profile[i]), v(1, profile[j]), v(1, profile[k]));
    tri(v(-1, profile[i]), v(-1, profile[k]), v(-1, profile[j]));
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  return geo;
}

const PLACEHOLDER_ART = '#b9b2a7';

function rectShape(x0: number, y0: number, x1: number, y1: number): THREE.Shape {
  const s = new THREE.Shape();
  s.moveTo(x0, y0); s.lineTo(x1, y0); s.lineTo(x1, y1); s.lineTo(x0, y1); s.closePath();
  return s;
}

function shadowed<T extends THREE.Mesh>(m: T, receive = false): T {
  m.castShadow = true;
  m.receiveShadow = receive;
  return m;
}

function box(name: string, w: number, h: number, t: number, zFront: number, mat: THREE.Material, receive = false): THREE.Mesh {
  const m = shadowed(new THREE.Mesh(new THREE.BoxGeometry(w, h, t), mat), receive);
  m.name = name;
  m.position.z = zFront - t / 2;
  return m;
}

function lighten(color: string): THREE.Color {
  return new THREE.Color(color).lerp(new THREE.Color('#ffffff'), 0.6);
}

/** `pw` × `ph` is the shown outer size (the package, clamped to the drawn rabbet); the window stays where dims put it. */
function buildMat(spec: FrameSpec, dims: FrameDims, zFront: number, pw: number, ph: number): THREE.Mesh {
  const t = dims.layers.mat ?? 0;
  const off = dims.matWindowOffset!, win = dims.matWindow!;
  const x0 = -dims.package.width / 2 + off.left, x1 = x0 + win.width;
  const y1 = dims.package.height / 2 - off.top, y0 = y1 - win.height;

  const shape = rectShape(-pw / 2, -ph / 2, pw / 2, ph / 2);
  shape.holes.push(rectShape(x0, y0, x1, y1));
  const slab = shadowed(new THREE.Mesh(
    new THREE.ExtrudeGeometry(shape, { depth: t, bevelEnabled: false }),
    new THREE.MeshStandardMaterial({ color: spec.mat.color, roughness: 0.95 }),
  ), true);
  slab.name = 'mat';
  slab.position.z = zFront - t;

  // 45 degree bevel: opening at the front paper edge narrows toward the back, showing the lighter core.
  const b = Math.min(t, win.width / 2, win.height / 2);
  const front = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  const back = [[x0 + b, y0 + b], [x1 - b, y0 + b], [x1 - b, y1 - b], [x0 + b, y1 - b]];
  const pos: number[] = [];
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    const f0 = [...front[i], t], f1 = [...front[j], t], b0 = [...back[i], 0], b1 = [...back[j], 0];
    pos.push(...f0, ...b0, ...b1, ...f0, ...b1, ...f1);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  const bevel = shadowed(new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
    color: lighten(spec.mat.color), roughness: 0.9, side: THREE.DoubleSide,
  })));
  bevel.name = 'mat-bevel';
  slab.add(bevel);
  return slab;
}

const textureCache = new Map<string, THREE.Texture>();
const urlCache = new Map<string, Promise<string | null>>();
let artSource: (key: string) => Promise<Blob | null> = async () => null;
/** Photo keys with no stored blob; their art shows the placeholder. */
const missingArt = new Set<string>();

/** Where artwork blobs come from (the photo store). Set once at app start. */
export function setArtSource(get: (key: string) => Promise<Blob | null>): void {
  artSource = get;
}

/** An object URL for the stored artwork, made once per key; null when the photo is missing. */
export function artImageUrl(key: string): Promise<string | null> {
  let p = urlCache.get(key);
  if (!p) {
    p = artSource(key).then(b => (b ? URL.createObjectURL(b) : null), () => null);
    urlCache.set(key, p);
    void p.then(url => { if (!url) missingArt.add(key); });
  }
  return p;
}

/**
 * One texture per photo key; the cache owns it, so it survives rebuilds and disposeFrameGroup.
 * It starts empty and fills in when the blob has loaded.
 */
export function getArtTexture(key: string): THREE.Texture {
  let tex = textureCache.get(key);
  if (!tex) {
    const t = new THREE.Texture();
    tex = t;
    t.colorSpace = THREE.SRGBColorSpace;
    textureCache.set(key, t);
    void artImageUrl(key).then(url => {
      if (!url) return;
      new THREE.TextureLoader().load(url, loaded => { t.image = loaded.image; t.needsUpdate = true; });
    });
  }
  return tex;
}

/** Disposes geometries and materials in the group (not cached art textures). */
export function disposeFrameGroup(group: THREE.Object3D): void {
  group.traverse(o => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    m.geometry.dispose();
    for (const mat of Array.isArray(m.material) ? m.material : [m.material]) mat.dispose();
  });
}

function buildArt(spec: FrameSpec, pw: number, ph: number, zCenter: number): THREE.Mesh {
  const w = spec.mat.enabled ? Math.min(spec.art.width, pw) : pw;
  const h = spec.mat.enabled ? Math.min(spec.art.height, ph) : ph;
  // The art lies a few thousandths in front of the backing. The polygon offset pulls it forward in the depth
  // test so it doesn't z-fight the backing; this only helps the close-up, because the main viewport's
  // logarithmic depth buffer writes its own depth and overrides it. Keep it out of the shadow pass too
  // (no acne on a sheet that thin).
  const material = new THREE.MeshStandardMaterial({
    color: PLACEHOLDER_ART, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4,
  });
  const key = spec.art.imageKey;
  if (key && !missingArt.has(key)) {
    material.map = getArtTexture(key);
    material.color.set('#ffffff');
    // No blob for this key (a photo that never arrived): the no-image placeholder, not an empty (black) texture.
    void artImageUrl(key).then(url => {
      if (url) return;
      material.map = null;
      material.color.set(PLACEHOLDER_ART);
      material.needsUpdate = true;
    });
  }
  const m = new THREE.Mesh(new THREE.PlaneGeometry(Math.max(w, 0), Math.max(h, 0)), material);
  m.name = 'art';
  m.position.z = zCenter;
  return m;
}

export function buildFrameGroup(spec: FrameSpec, dims: FrameDims): THREE.Group {
  const group = new THREE.Group();
  const F = spec.moulding.faceWidth, D = spec.moulding.depth;
  const R = Math.min(spec.moulding.rabbetWidth, F * 0.9);
  const rd = Math.min(dims.rabbetDepth, D * 0.9);
  const W = dims.outer.width, H = dims.outer.height;

  const woodMat = new THREE.MeshStandardMaterial({ color: spec.moulding.woodTone, flatShading: true, roughness: 0.8 });
  const profile = mouldingProfile(F, D, R, rd);
  const bars: [string, number, number, number, number][] = [
    ['bar-top', W, Math.PI, 0, H / 2],
    ['bar-right', H, Math.PI / 2, W / 2, 0],
    ['bar-bottom', W, 0, 0, -H / 2],
    ['bar-left', H, -Math.PI / 2, -W / 2, 0],
  ];
  for (const [name, len, rot, x, y] of bars) {
    const bar = shadowed(new THREE.Mesh(buildMiteredBar(profile, len), woodMat), true);
    bar.name = name;
    bar.rotation.z = rot;
    bar.position.set(x, y, 0);
    group.add(bar);
  }

  // An impossible rabbet (wider than the face) is drawn narrower than computed; keep the layers inside
  // the drawn rabbet so they don't poke through the moulding, and the mat window and art stay in view.
  const drawnRim = F - R;
  const pw = Math.min(dims.package.width, Math.max(W - 2 * drawnRim, 0));
  const ph = Math.min(dims.package.height, Math.max(H - 2 * drawnRim, 0));
  const present = [dims.layers.glass !== null && spec.glass.enabled, dims.matWindow !== null && dims.matWindowOffset !== null && spec.mat.enabled, true, true];

  let z = rd;
  if (present[0]) {
    const t = dims.layers.glass ?? 0;
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: '#ffffff', transmission: 0.9, roughness: 0.05, transparent: true, opacity: 0.25, thickness: t,
    });
    const glass = box('glass', pw, ph, t, z, glassMat);
    glass.castShadow = false; // clear glass must not shade the mat and art
    group.add(glass);
    z -= t;
  }
  if (present[1]) {
    const mat = buildMat(spec, dims, z, pw, ph);
    group.add(mat);
    z -= dims.layers.mat ?? 0;
  }
  const art = buildArt(spec, pw, ph, z - dims.layers.art / 2);
  if (present[1]) {
    // Center the art on the mat window, which sits off-center when the reveals differ
    // (a weighted bottom moves the window, and the art, up).
    const off = dims.matWindowOffset!;
    art.position.x = (off.left - off.right) / 2;
    art.position.y = (off.bottom - off.top) / 2;
  }
  group.add(art);
  z -= dims.layers.art;
  const backing = box('backing', pw, ph, dims.layers.backing, z,
    new THREE.MeshStandardMaterial({ color: '#8a6f4e', roughness: 0.9 }), true);
  group.add(backing);
  return group;
}
