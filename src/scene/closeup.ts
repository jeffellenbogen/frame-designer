import * as THREE from 'three';
import type { FrameDims, FrameSpec } from '../model/types';
import { buildFrameGroup, disposeFrameGroup } from './frameMesh';
import { drawSideSection, sideSectionLayout, type SideLayout } from './sideSection';

export type CloseupView = 'front' | 'corner' | 'section' | 'side';

/** Section camera angles, in degrees: yaw from the front (+z) toward the cut face (+x), pitch up. */
export interface SectionTurn { yaw: number; pitch: number }
export const SECTION_DEFAULT: SectionTurn = { yaw: 78, pitch: 10 };
/** The cut face looks along +x, so yaw stays between front-on and rear-on with the face in view. */
export const SECTION_YAW: [number, number] = [15, 165];
export const SECTION_PITCH: [number, number] = [-35, 50];
const DEG_PER_PX = 0.4;

const clamp = (v: number, [lo, hi]: [number, number]) => Math.min(hi, Math.max(lo, v));

/** Zoom limits, as a multiple of the view's fitted size (1 = fit). */
export const ZOOM_RANGE: [number, number] = [0.5, 12];
export const clampZoom = (z: number): number => clamp(z, ZOOM_RANGE);

/** The zoom after a wheel step: up zooms in. A trackpad pinch (ctrlKey) sends small deltas, so it counts more per pixel. */
export function wheelZoom(zoom: number, deltaY: number, pinch: boolean): number {
  return clampZoom(zoom * Math.exp(-deltaY * (pinch ? 0.01 : 0.0015)));
}

/** Pan offset in the view plane (world units along the camera's right and up). */
export interface Pan { x: number; y: number }

/**
 * The pan after zooming in by `k` with the cursor at `at` (its world offset from the view centre),
 * so the point under the cursor stays there.
 */
export function zoomAtPoint(pan: Pan, at: Pan, k: number): Pan {
  return { x: pan.x + at.x * (1 - 1 / k), y: pan.y + at.y * (1 - 1 / k) };
}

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
  /** The Side view is a flat drawing of the cut (sideSection.ts), not the 3D scene. */
  private svg: SVGSVGElement;
  private side: SideLayout | null = null;
  private zoom = 1;
  private pan: Pan = { x: 0, y: 0 };
  /** World units per screen pixel at the target, from the last framing (for panning and zoom-at-cursor). */
  private unitsPerPx = 0;
  private controls: HTMLElement;
  private group: THREE.Group | null = null;
  private sig = '';
  private view: CloseupView = 'front';
  private spec: FrameSpec | null = null;
  private dims: FrameDims | null = null;
  private ro: ResizeObserver;
  private turn: SectionTurn = { ...SECTION_DEFAULT };
  private drag: { x: number; y: number; id: number; mode: 'turn' | 'pan' } | null = null;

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
    this.renderer.setAnimationLoop(() => { if (this.view !== 'side') this.renderer.render(this.scene, this.camera); });
    this.svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    this.svg.setAttribute('class', 'closeup-side');
    this.svg.setAttribute('role', 'img');
    this.svg.setAttribute('aria-label', 'Side view of the cut through the top rail');
    this.svg.style.display = 'none';
    container.appendChild(this.svg);
    for (const el of [this.renderer.domElement, this.svg] as Element[]) {
      el.addEventListener('pointerdown', this.onDown as EventListener);
      el.addEventListener('pointermove', this.onMove as EventListener);
      el.addEventListener('pointerup', this.onUp);
      el.addEventListener('pointercancel', this.onUp);
      el.addEventListener('dblclick', this.onReset);
      el.addEventListener('wheel', this.onWheel as EventListener, { passive: false });
    }
    this.controls = document.createElement('div');
    this.controls.className = 'closeup-zoom';
    const btn = (text: string, title: string, fn: () => void) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'closeup-zoom-btn';
      b.textContent = text;
      b.title = title;
      b.setAttribute('aria-label', title);
      b.addEventListener('click', fn);
      return b;
    };
    this.controls.append(
      btn('−', 'Zoom out', () => this.zoomBy(1 / 1.5)),
      btn('+', 'Zoom in', () => this.zoomBy(1.5)),
      btn('Fit', 'Fit the view', () => this.resetView()),
    );
    container.appendChild(this.controls);
    this.syncCursor();
  }

  /** Zooms about the view centre (the zoom buttons). */
  zoomBy(k: number): void {
    this.setZoom(this.zoom * k, { x: 0, y: 0 });
  }

  /** Back to the fitted view: zoom 1, no pan (and the default angle in Section). */
  resetView(): void {
    this.zoom = 1;
    this.pan = { x: 0, y: 0 };
    if (this.view === 'section') this.turn = { ...SECTION_DEFAULT };
    this.reframe();
  }

  private setZoom(z: number, at: Pan): void {
    const next = clampZoom(z);
    const k = next / this.zoom;
    if (k === 1) return;
    this.pan = zoomAtPoint(this.pan, at, k);
    this.zoom = next;
    if (this.zoom === 1) this.pan = { x: 0, y: 0 };
    this.reframe();
  }

  private reframe(): void {
    if (this.spec && this.dims) this.frameCamera(this.spec, this.dims);
  }

  /** The cursor's world offset from the view centre, along the camera's right and up. */
  private offsetOf(e: { clientX: number; clientY: number }): Pan {
    const r = this.container.getBoundingClientRect();
    return { x: (e.clientX - r.left - r.width / 2) * this.unitsPerPx, y: -(e.clientY - r.top - r.height / 2) * this.unitsPerPx };
  }

  private onWheel = (e: WheelEvent): void => {
    if (!this.spec) return;
    e.preventDefault();
    this.setZoom(wheelZoom(this.zoom, e.deltaY, e.ctrlKey), this.offsetOf(e));
  };

  // Section: drag turns the view around the cut, within limits. Other views: drag pans once zoomed in.
  // Double-click resets the view.
  private onDown = (e: PointerEvent): void => {
    if (e.button !== 0) return;
    const mode = this.view === 'section' ? 'turn' : 'pan';
    if (mode === 'pan' && this.zoom <= 1) return;
    this.drag = { x: e.clientX, y: e.clientY, id: e.pointerId, mode };
    (e.currentTarget as Element | null)?.setPointerCapture?.(e.pointerId);
    this.surface().classList.add('turning');
  };

  private onMove = (e: PointerEvent): void => {
    if (!this.drag || e.pointerId !== this.drag.id) return;
    const dx = e.clientX - this.drag.x, dy = e.clientY - this.drag.y;
    if (this.drag.mode === 'turn') this.turn = turnSection(this.turn, dx, dy);
    else this.pan = { x: this.pan.x - dx * this.unitsPerPx, y: this.pan.y + dy * this.unitsPerPx };
    this.drag.x = e.clientX;
    this.drag.y = e.clientY;
    this.reframe();
  };

  private onUp = (): void => {
    this.drag = null;
    this.surface().classList.remove('turning');
  };

  private onReset = (): void => this.resetView();

  /** The element the view is drawn on: the drawing in Side, the 3D canvas otherwise. */
  private surface(): Element {
    return this.view === 'side' ? this.svg : this.renderer.domElement;
  }

  private syncCursor(): void {
    const side = this.view === 'side';
    this.svg.style.display = side ? '' : 'none';
    this.renderer.domElement.style.display = side ? 'none' : '';
    this.svg.classList.remove('turnable');
    this.renderer.domElement.classList.remove('turnable');
    const el = this.surface();
    const turn = this.view === 'section';
    const pan = !turn && this.zoom > 1;
    el.classList.toggle('turnable', turn || pan);
    if (side) {
      this.svg.querySelector('title')?.remove();
      return;
    }
    (el as HTMLElement).title = turn ? 'Drag to turn · scroll to zoom · double-click to reset'
      : pan ? 'Drag to move · scroll to zoom · double-click to fit' : 'Scroll to zoom';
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
    if (v !== this.view) { this.zoom = 1; this.pan = { x: 0, y: 0 }; }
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
    this.controls.remove();
    this.svg.remove();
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
    this.side = null;
    if (!spec || !dims) { this.svg.replaceChildren(); return; }
    if (view === 'side') {
      this.side = sideSectionLayout(spec, dims);
      this.frameCamera(spec, dims);
      return;
    }
    const group = buildFrameGroup(spec, dims);
    if (view === 'section') applySection(group, Math.max(dims.outer.width, dims.outer.height, spec.moulding.depth) * 2);
    this.group = group;
    this.scene.add(group);
    this.frameCamera(spec, dims);
  }

  private frameCamera(spec: FrameSpec, dims: FrameDims): void {
    if (this.view === 'side') { this.frameSide(); return; }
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
    fitW /= this.zoom;
    fitH /= this.zoom;
    const y = (yaw * Math.PI) / 180, p = (pitch * Math.PI) / 180;
    const dir = new THREE.Vector3(Math.sin(y) * Math.cos(p), Math.sin(p), Math.cos(y) * Math.cos(p));
    // The camera's right and up, for the pan offset.
    const right = new THREE.Vector3(0, 1, 0).cross(dir).normalize();
    const up = dir.clone().cross(right).normalize();
    target.addScaledVector(right, this.pan.x).addScaledVector(up, this.pan.y);
    const hPx = Math.max(this.container.clientHeight, 1);
    const aspect = Math.max(this.container.clientWidth, 1) / hPx;
    const c = this.camera;
    const t = Math.tan((c.fov * Math.PI) / 360);
    const dist = Math.max(fitH / (2 * t), fitW / (2 * t * aspect));
    c.position.copy(target).addScaledVector(dir, dist);
    c.lookAt(target);
    // Depth precision scales with the near plane; a near plane tied to the distance keeps the
    // thin layers (art on backing, mat on art) from z-fighting when a large frame pushes the camera back.
    c.near = Math.max(0.05, dist / 100);
    c.far = dist * 4 + Math.max(W, H) * 2;
    c.updateProjectionMatrix();
    this.unitsPerPx = (2 * dist * t) / hPx;
    this.syncCursor();
  }

  /** Fits the Side drawing to the panel, then applies zoom and pan (pan.y is up, the drawing's u is down). */
  private frameSide(): void {
    const L = this.side;
    if (!L) return;
    const w = Math.max(this.container.clientWidth, 1), h = Math.max(this.container.clientHeight, 1);
    // Room above for the caption, and below for the labels and the zoom buttons.
    const top = 26, bottom = 74;
    const fw = L.fit.x1 - L.fit.x0, fh = L.fit.u1 - L.fit.u0;
    const scale = Math.min(w / fw, Math.max(h - top - bottom, 40) / fh) * this.zoom;
    const cx = (L.fit.x0 + L.fit.x1) / 2 + this.pan.x;
    const cu = (L.fit.u0 + L.fit.u1) / 2 - this.pan.y;
    const cy = (top + h - bottom) / 2; // where the fitted drawing's centre sits on screen
    this.unitsPerPx = 1 / scale;
    drawSideSection(this.svg, L, { x0: cx - w / 2 / scale, u0: cu - cy / scale, scale }, w, h);
    this.syncCursor();
  }

  private resize(): void {
    const w = Math.max(this.container.clientWidth, 1), h = Math.max(this.container.clientHeight, 1);
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (this.spec && this.dims) this.frameCamera(this.spec, this.dims);
  }
}
