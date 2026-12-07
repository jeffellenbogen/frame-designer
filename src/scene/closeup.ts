import * as THREE from 'three';
import type { FrameDims, FrameSpec } from '../model/types';
import { buildFrameGroup, disposeFrameGroup } from './frameMesh';

export type CloseupView = 'front' | 'corner' | 'section' | 'exploded';

const LABEL_NAMES: [string, string][] = [['glass', 'Glass'], ['mat', 'Mat'], ['art', 'Artwork'], ['backing', 'Backing']];

/**
 * Exploded-view gap between adjacent layers, in inches: the stack spreads over about a quarter
 * of the frame's larger outer dimension (the moulding is one more stop, hence +1), at least 1" between layers.
 */
export function explodeStep(dims: FrameDims, presentCount: number): number {
  const n = Math.max(presentCount, 1);
  return Math.max(1, (0.45 * Math.max(dims.outer.width, dims.outer.height)) / (n + 1));
}

/** Layers present in the build (names match the meshes buildFrameGroup creates). */
function presentLayerCount(spec: FrameSpec, dims: FrameDims): number {
  const glass = dims.layers.glass !== null && spec.glass.enabled;
  const mat = dims.matWindow !== null && dims.matWindowOffset !== null && spec.mat.enabled;
  return 2 + (glass ? 1 : 0) + (mat ? 1 : 0);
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
  private labels: { el: HTMLElement; line: SVGLineElement; dot: SVGCircleElement; anchor: THREE.Vector3 }[] = [];
  private labelLayer: HTMLElement | null = null;
  private stackDepth = 0;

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
    this.renderer.setAnimationLoop(() => { this.renderer.render(this.scene, this.camera); this.positionLabels(); });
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
    this.view = v;
    this.rebuild();
  }

  dispose(): void {
    this.renderer.setAnimationLoop(null);
    this.ro.disconnect();
    this.removeGroup();
    this.removeLabels();
    if (this.scene.background instanceof THREE.Texture) this.scene.background.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  private removeGroup(): void {
    if (!this.group) return;
    this.scene.remove(this.group);
    disposeFrameGroup(this.group);
    this.group = null;
    this.removeLabels();
  }

  private removeLabels(): void {
    this.labelLayer?.remove();
    this.labelLayer = null;
    this.labels = [];
  }

  /** One HTML label per present layer, front to back, in a column at the panel's right with a leader to the layer. */
  private buildLabels(group: THREE.Group): void {
    const layer = document.createElement('div');
    layer.className = 'closeup-labels';
    layer.style.cssText = 'position:absolute;inset:0;pointer-events:none;overflow:hidden;';
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('style', 'position:absolute;inset:0;width:100%;height:100%;overflow:visible;');
    layer.appendChild(svg);
    const items: [string, string][] = [...LABEL_NAMES.filter(([n]) => group.getObjectByName(n)), ['bar-right', 'Frame']];
    for (const [name, text] of items) {
      const box = new THREE.Box3().setFromObject(group.getObjectByName(name)!);
      const c = box.getCenter(new THREE.Vector3());
      const el = document.createElement('div');
      el.textContent = text;
      el.style.cssText = 'position:absolute;left:0;top:0;white-space:nowrap;font:600 12px system-ui,sans-serif;color:#2b2620;'
        + 'background:rgba(255,255,255,0.88);padding:1px 6px;border-radius:3px;border:1px solid rgba(0,0,0,0.2);';
      layer.appendChild(el);
      const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      line.setAttribute('stroke', 'rgba(43,38,32,0.6)');
      line.setAttribute('stroke-width', '1');
      svg.appendChild(line);
      const dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      dot.setAttribute('r', '2.5');
      dot.setAttribute('fill', '#2b2620');
      svg.appendChild(dot);
      this.labels.push({ el, line, dot, anchor: new THREE.Vector3(box.max.x, 0, c.z) });
    }
    if (getComputedStyle(this.container).position === 'static') this.container.style.position = 'relative';
    this.container.appendChild(layer);
    this.labelLayer = layer;
  }

  private labelColumnWidth(): number {
    return Math.min(84, this.container.clientWidth * 0.3);
  }

  private positionLabels(): void {
    const n = this.labels.length;
    if (!n) return;
    const w = this.container.clientWidth, h = this.container.clientHeight;
    const colX = w - this.labelColumnWidth() + 14;
    const gap = Math.min(30, Math.max((h - 20) / n, 18));
    const top = (h - gap * (n - 1)) / 2;
    const v = new THREE.Vector3();
    this.labels.forEach(({ el, line, dot, anchor }, i) => {
      v.copy(anchor).project(this.camera);
      const ax = (v.x * 0.5 + 0.5) * w, ay = (-v.y * 0.5 + 0.5) * h;
      const hh = el.offsetHeight / 2;
      const ly = Math.min(Math.max(top + i * gap, hh + 2), h - hh - 2);
      el.style.transform = `translate(${colX.toFixed(1)}px, ${(ly - hh).toFixed(1)}px)`;
      line.setAttribute('x1', ax.toFixed(1)); line.setAttribute('y1', ay.toFixed(1));
      line.setAttribute('x2', (colX).toFixed(1)); line.setAttribute('y2', ly.toFixed(1));
      dot.setAttribute('cx', ax.toFixed(1)); dot.setAttribute('cy', ay.toFixed(1));
    });
  }

  private rebuild(): void {
    const { spec, dims, view } = this;
    const sig = spec && dims ? JSON.stringify([{ ...spec, placement: null, name: null }, dims.outer, dims.rabbetDepth, view]) : '';
    if (sig === this.sig) return;
    this.sig = sig;
    this.removeGroup();
    if (!spec || !dims) return;
    const step = view === 'exploded' ? explodeStep(dims, presentLayerCount(spec, dims)) : 0;
    const group = buildFrameGroup(spec, dims, { explode: step });
    // stack depth for the camera: from the moulding's back to the front-most layer's front face
    this.stackDepth = Math.max(new THREE.Box3().setFromObject(group).max.z, spec.moulding.depth);
    if (view === 'section') applySection(group, Math.max(dims.outer.width, dims.outer.height, spec.moulding.depth) * 2);
    this.group = group;
    this.scene.add(group);
    if (view === 'exploded') this.buildLabels(group);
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
        // look into the cut through the top rail: profile, rabbet notch and the stack in it
        target = new THREE.Vector3(0, H / 2 - F * 1.1, D / 2);
        yaw = 78; pitch = 10; fitW = fitH = Math.max(F * 2.4, D * 3);
        break;
      case 'exploded':
        // whole stack, moulding back (z = 0) to the front-most layer; side-on so the gaps read
        yaw = 60; pitch = 18;
        {
          const Z = Math.max(this.stackDepth, D);
          const ry = (yaw * Math.PI) / 180, rp = (pitch * Math.PI) / 180;
          target = new THREE.Vector3(0, 0, Z / 2);
          // projected extent of the W x H x Z box; the label column is excluded via a view offset below
          fitW = (W * Math.cos(ry) + Z * Math.sin(ry)) * 1.08;
          fitH = (H * Math.cos(rp) + (W * Math.sin(ry) + Z * Math.cos(ry)) * Math.sin(rp)) * 1.15;
        }
        break;
      default:
        target = new THREE.Vector3(0, 0, D / 2);
        yaw = 0; pitch = 0; fitW = W * 1.12; fitH = H * 1.12;
    }
    const y = (yaw * Math.PI) / 180, p = (pitch * Math.PI) / 180;
    const dir = new THREE.Vector3(Math.sin(y) * Math.cos(p), Math.sin(p), Math.cos(y) * Math.cos(p));
    const t = Math.tan((this.camera.fov * Math.PI) / 360);
    // Exploded: reserve a column at the right of the panel for labels by fitting into the rest of
    // the width and sliding the view window so the stack sits left of the column.
    const pw = Math.max(this.container.clientWidth, 1), ph = Math.max(this.container.clientHeight, 1);
    const lp = this.view === 'exploded' && this.labels.length ? this.labelColumnWidth() : 0;
    if (lp) this.camera.setViewOffset(pw, ph, lp / 2, 0, pw, ph); else this.camera.clearViewOffset();
    const aspect = (pw - lp) / ph;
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
