import * as THREE from 'three';
import type { FrameDims, FrameSpec } from '../model/types';
import { buildFrameGroup, disposeFrameGroup } from './frameMesh';

export type CloseupView = 'front' | 'corner' | 'section';

/** Section camera angles, in degrees: yaw from the front (+z) toward the cut face (+x), pitch up. */
export interface SectionTurn { yaw: number; pitch: number }
export const SECTION_DEFAULT: SectionTurn = { yaw: 78, pitch: 10 };
/** The cut face looks along +x, so yaw stays between front-on and rear-on with the face in view. */
export const SECTION_YAW: [number, number] = [15, 165];
export const SECTION_PITCH: [number, number] = [-35, 50];
const DEG_PER_PX = 0.4;

const clamp = (v: number, [lo, hi]: [number, number]) => Math.min(hi, Math.max(lo, v));

/** The section angle after a drag of (dx, dy) pixels: right swings toward the front, down looks from above. */
export function turnSection(t: SectionTurn, dx: number, dy: number): SectionTurn {
  return { yaw: clamp(t.yaw - dx * DEG_PER_PX, SECTION_YAW), pitch: clamp(t.pitch + dy * DEG_PER_PX, SECTION_PITCH) };
}

/** Keeps x <= 0: the section cut runs through the frame's vertical center line. */
const SECTION_PLANE = new THREE.Plane(new THREE.Vector3(-1, 0, 0), 0);
const CAP_COLORS: Record<string, string> = { glass: '#bcd3d6', backing: '#8a6f4e' };

function gradient(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 4; c.height = 256;
  const g = c.getContext('2d');
  if (g) {
    const grad = g.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0, '#f3efe9');
    grad.addColorStop(1, '#d9d2c7');
    g.fillStyle = grad;
    g.fillRect(0, 0, 4, 256);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function meshColor(m: THREE.Mesh): THREE.Color {
  const mat = (Array.isArray(m.material) ? m.material[0] : m.material) as THREE.MeshStandardMaterial;
  const base = CAP_COLORS[m.name] ? new THREE.Color(CAP_COLORS[m.name]) : (mat.color?.clone() ?? new THREE.Color('#999'));
  // a lighter cut face reads as "sawn" against the moulding's outer faces
  return base.lerp(new THREE.Color('#ffffff'), 0.15);
}

/**
 * Clip every material at x = 0 and fill each cut solid with a stencil-masked cap so the
 * profile reads as solid material (three.js clipping-stencil technique).
 */
function applySection(group: THREE.Group, capSize: number): void {
  const solids: THREE.Mesh[] = [];
  group.traverse(o => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    for (const mat of Array.isArray(m.material) ? m.material : [m.material]) mat.clippingPlanes = [SECTION_PLANE];
    // closed solids only: bars, glass, mat slab and backing (the art plane and mat bevel are open surfaces)
    if (/^bar-|^glass$|^mat$|^backing$/.test(m.name)) solids.push(m);
  });
  solids.forEach((m, i) => {
    const base = { depthWrite: false, depthTest: false, colorWrite: false, stencilWrite: true, stencilFunc: THREE.AlwaysStencilFunc, clippingPlanes: [SECTION_PLANE] };
    const back = new THREE.Mesh(m.geometry, new THREE.MeshBasicMaterial({
      ...base, side: THREE.BackSide,
      stencilFail: THREE.IncrementWrapStencilOp, stencilZFail: THREE.IncrementWrapStencilOp, stencilZPass: THREE.IncrementWrapStencilOp,
    }));
    const front = new THREE.Mesh(m.geometry, new THREE.MeshBasicMaterial({
      ...base, side: THREE.FrontSide,
      stencilFail: THREE.DecrementWrapStencilOp, stencilZFail: THREE.DecrementWrapStencilOp, stencilZPass: THREE.DecrementWrapStencilOp,
    }));
    back.renderOrder = 1 + i * 3;
    front.renderOrder = 2 + i * 3;
    m.add(back, front);

    // unlit, so the cut face reads as a flat section fill whatever the light direction
    const cap = new THREE.Mesh(new THREE.PlaneGeometry(capSize, capSize), new THREE.MeshBasicMaterial({
      color: meshColor(m), side: THREE.DoubleSide,
      stencilWrite: true, stencilRef: 0, stencilFunc: THREE.NotEqualStencilFunc,
      stencilFail: THREE.ReplaceStencilOp, stencilZFail: THREE.ReplaceStencilOp, stencilZPass: THREE.ReplaceStencilOp,
    }));
    cap.name = 'section-cap';
    cap.rotation.y = Math.PI / 2; // faces +x, lies in the cut plane
    cap.renderOrder = 3 + i * 3;
    group.add(cap);
  });
}

/** Second, smaller renderer showing the selected frame up close. */
export class Closeup {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(30, 1, 0.05, 1000);
  private group: THREE.Group | null = null;
  private sig = '';
  private view: CloseupView = 'front';
  private spec: FrameSpec | null = null;
  private dims: FrameDims | null = null;
  private ro: ResizeObserver;
  private turn: SectionTurn = { ...SECTION_DEFAULT };
  private drag: { x: number; y: number; id: number } | null = null;

  constructor(private container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, stencil: true });
    this.renderer.localClippingEnabled = true;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    container.appendChild(this.renderer.domElement);
    this.scene.background = gradient();
    const key = new THREE.DirectionalLight(0xffffff, 2.0);
    key.position.set(-20, 30, 40);
    const fill = new THREE.DirectionalLight(0xfff4e6, 0.6);
    fill.position.set(30, -10, 20);
    this.scene.add(new THREE.AmbientLight(0xffffff, 0.9), key, fill);
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(container);
    this.resize();
    // continuous loop so late-loading art textures appear without extra wiring
    this.renderer.setAnimationLoop(() => this.renderer.render(this.scene, this.camera));
    const el = this.renderer.domElement;
    el.addEventListener('pointerdown', this.onDown);
    el.addEventListener('pointermove', this.onMove);
    el.addEventListener('pointerup', this.onUp);
    el.addEventListener('pointercancel', this.onUp);
    el.addEventListener('dblclick', this.onReset);
    this.syncCursor();
  }

  // Section only: drag turns the view around the cut, within limits; double-click resets.
  private onDown = (e: PointerEvent): void => {
    if (this.view !== 'section' || e.button !== 0) return;
    this.drag = { x: e.clientX, y: e.clientY, id: e.pointerId };
    this.renderer.domElement.setPointerCapture?.(e.pointerId);
    this.renderer.domElement.classList.add('turning');
  };

  private onMove = (e: PointerEvent): void => {
    if (!this.drag || e.pointerId !== this.drag.id) return;
    this.turn = turnSection(this.turn, e.clientX - this.drag.x, e.clientY - this.drag.y);
    this.drag.x = e.clientX;
    this.drag.y = e.clientY;
    if (this.spec && this.dims) this.frameCamera(this.spec, this.dims);
  };

  private onUp = (): void => {
    this.drag = null;
    this.renderer.domElement.classList.remove('turning');
  };

  private onReset = (): void => {
    if (this.view !== 'section') return;
    this.turn = { ...SECTION_DEFAULT };
    if (this.spec && this.dims) this.frameCamera(this.spec, this.dims);
  };

  private syncCursor(): void {
    const el = this.renderer.domElement;
    const on = this.view === 'section';
    el.classList.toggle('turnable', on);
    el.title = on ? 'Drag to turn · double-click to reset' : '';
  }

  show(spec: FrameSpec, dims: FrameDims): void {
    this.spec = spec;
    this.dims = dims;
    this.rebuild();
  }

  clear(): void {
    this.spec = null;
    this.dims = null;
    this.rebuild();
  }

  setView(v: CloseupView): void {
    if (v === 'section' && this.view !== 'section') this.turn = { ...SECTION_DEFAULT };
    this.view = v;
    this.syncCursor();
    this.rebuild();
  }

  dispose(): void {
    this.renderer.setAnimationLoop(null);
    this.ro.disconnect();
    this.removeGroup();
    if (this.scene.background instanceof THREE.Texture) this.scene.background.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  private removeGroup(): void {
    if (!this.group) return;
    this.scene.remove(this.group);
    disposeFrameGroup(this.group);
    this.group = null;
  }

  private rebuild(): void {
    const { spec, dims, view } = this;
    const sig = spec && dims ? JSON.stringify([{ ...spec, placement: null, name: null }, dims.outer, dims.rabbetDepth, view]) : '';
    if (sig === this.sig) return;
    this.sig = sig;
    this.removeGroup();
    if (!spec || !dims) return;
    const group = buildFrameGroup(spec, dims);
    if (view === 'section') applySection(group, Math.max(dims.outer.width, dims.outer.height, spec.moulding.depth) * 2);
    this.group = group;
    this.scene.add(group);
    this.frameCamera(spec, dims);
  }

  private frameCamera(spec: FrameSpec, dims: FrameDims): void {
    const W = dims.outer.width, H = dims.outer.height;
    const F = Math.max(spec.moulding.faceWidth, 0.25), D = Math.max(spec.moulding.depth, 0.25);
    let target: THREE.Vector3, yaw: number, pitch: number, fitW: number, fitH: number;
    switch (this.view) {
      case 'corner':
        // top-right corner, seen from the front at an angle
        target = new THREE.Vector3(W / 2 - F, H / 2 - F, D / 2);
        yaw = 35; pitch = 25; fitW = fitH = Math.max(F * 6, 8);
        break;
      case 'section':
        // look into the cut through the top rail: profile, rabbet notch and the stack in it,
        // from the front side or, turned, from behind
        target = new THREE.Vector3(0, H / 2 - F * 1.1, D / 2);
        ({ yaw, pitch } = this.turn);
        fitW = fitH = Math.max(F * 2.4, D * 3);
        break;
      default:
        target = new THREE.Vector3(0, 0, D / 2);
        yaw = 0; pitch = 0; fitW = W * 1.12; fitH = H * 1.12;
    }
    const y = (yaw * Math.PI) / 180, p = (pitch * Math.PI) / 180;
    const dir = new THREE.Vector3(Math.sin(y) * Math.cos(p), Math.sin(p), Math.cos(y) * Math.cos(p));
    const t = Math.tan((this.camera.fov * Math.PI) / 360);
    const aspect = Math.max(this.container.clientWidth, 1) / Math.max(this.container.clientHeight, 1);
    const dist = Math.max(fitH / (2 * t), fitW / (2 * t * aspect));
    this.camera.position.copy(target).addScaledVector(dir, dist);
    this.camera.lookAt(target);
    // Depth precision scales with the near plane; a near plane tied to the distance keeps the
    // thin layers (art on backing, mat on art) from z-fighting when a large frame pushes the camera back.
    this.camera.near = Math.max(0.05, dist / 100);
    this.camera.far = dist * 4 + Math.max(W, H) * 2;
    this.camera.updateProjectionMatrix();
  }

  private resize(): void {
    const w = Math.max(this.container.clientWidth, 1), h = Math.max(this.container.clientHeight, 1);
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (this.spec && this.dims) this.frameCamera(this.spec, this.dims);
  }
}
