import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { FrameDims, FrameSpec, Project } from '../model/types';
import { roomWallOf } from '../model/room';
import { solveProjectRoom, type RoomCamera } from '../calc/calibration';
import { pickDragWall, wallFrame, wallSize, wallToWorld, type RoomDims, type RoomWall, type Vec3 } from '../calc/roomGeometry';
import { buildFrameGroup, disposeFrameGroup } from './frameMesh';
import { clampPlacement, placementToWorld } from './placement';
import { aimRoomLight, buildRoomEnv, makeWallTextures, srgbTexture, type WallTextures } from './roomEnv';
import { ForegroundOverlay, foregroundPassNeeded } from './foregroundOverlay';
import { fitDistance, roomViewPose, threeCameraFrom, type RoomView } from './roomViews';

export type ViewName = 'front' | 'angle' | 'orbit' | RoomView;

const FOV = 30;
const TWEEN_MS = 400;
/** Same as --accent in styles.css. */
const ACCENT = 0x8f5530;

interface Entry { group: THREE.Group; sig: string; spec: FrameSpec; dims: FrameDims }
/** The corner scene's inputs, present only when room mode has a room, its photo and a camera solve. */
interface RoomScene { room: RoomDims; cam: RoomCamera; sig: string }

function disposeObject(o: THREE.Object3D): void {
  o.traverse(c => {
    const m = c as THREE.Mesh;
    m.geometry?.dispose();
    const mat = m.material as THREE.Material | THREE.Material[] | undefined;
    if (Array.isArray(mat)) mat.forEach(x => x.dispose());
    else mat?.dispose();
  });
}

function backdrop(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 4; c.height = 256;
  const g = c.getContext('2d');
  if (g) {
    const grad = g.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0, '#e9ebee');
    grad.addColorStop(1, '#b9bdc4');
    g.fillStyle = grad;
    g.fillRect(0, 0, 4, 256);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class Viewport {
  onSelect: (frameId: string) => void = () => {};
  onMove: (frameId: string, p: { x: number; y: number; wall?: RoomWall }) => void = () => {};

  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(FOV, 1, 1, 2000);
  private controls: OrbitControls;
  private env = new THREE.Group();
  private envSig = '';
  private light = new THREE.DirectionalLight(0xffffff, 2.2);
  private outline: THREE.LineLoop;
  private entries = new Map<string, Entry>();
  private project: Project | null = null;
  private view: ViewName = 'front';
  private tween: { t0: number; fromPos: THREE.Vector3; toPos: THREE.Vector3; fromTarget: THREE.Vector3; toTarget: THREE.Vector3 } | null = null;
  private ro: ResizeObserver;
  private raycaster = new THREE.Raycaster();
  private plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
  // Plain wall: a world-space offset on a plane. Room: a wall-space offset and the wall currently under the frame.
  private drag: { id: string; offset: THREE.Vector3; plane: THREE.Plane } | { id: string; room: { wall: RoomWall; dx: number; dy: number } } | null = null;
  private fitKey = '';
  private dimsById = new Map<string, FrameDims>();
  private photo: { key: string; canvas: HTMLCanvasElement } | null = null;
  private foreground = new ForegroundOverlay();
  private rs: RoomScene | null = null;
  private tex: { sig: string; t: WallTextures } | null = null;

  constructor(private container: HTMLElement) {
    // Logarithmic depth: the wall view puts the camera hundreds of inches from layers a few thousandths apart.
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, logarithmicDepthBuffer: true });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap; // PCFSoftShadowMap is gone in this three.js and only logs a warning
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    container.appendChild(this.renderer.domElement);

    this.scene.add(new THREE.AmbientLight(0xffffff, 0.9), this.light, this.light.target, this.env);
    this.light.castShadow = true;
    this.light.shadow.mapSize.set(2048, 2048);
    this.light.shadow.bias = -0.0005;
    this.light.shadow.normalBias = 0.02; // inches; keeps flat faces from shadowing themselves in patches

    this.outline = new THREE.LineLoop(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: ACCENT }));
    this.outline.visible = false;
    this.scene.add(this.outline);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enabled = false;
    this.controls.enableDamping = true;

    const el = this.renderer.domElement;
    el.addEventListener('pointerdown', this.onDown);
    el.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onUp);

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(container);
    this.resize();
    this.renderer.setAnimationLoop(this.tick);
  }

  update(project: Project, dimsById: Map<string, FrameDims>): void {
    this.project = project;
    this.dimsById = dimsById;
    const wasPhoto = this.photoView();
    this.rs = this.roomScene(project);
    if (wasPhoto !== this.photoView()) this.resize(false);
    const frameMode = project.mode === 'frame';
    const visible = frameMode
      ? project.frames.filter(f => f.id === (project.selectedFrameId ?? project.frames[0]?.id)).slice(0, 1)
      : project.frames;
    const keep = new Set<string>();
    for (const spec of visible) {
      const dims = dimsById.get(spec.id);
      if (!dims) continue;
      keep.add(spec.id);
      const sig = JSON.stringify([{ ...spec, placement: null }, dims.outer]);
      let e = this.entries.get(spec.id);
      if (!e || e.sig !== sig) {
        if (e) { this.scene.remove(e.group); disposeFrameGroup(e.group); }
        const group = buildFrameGroup(spec, dims); // the builder decides which parts cast and receive shadows
        this.scene.add(group);
        e = { group, sig, spec, dims };
        this.entries.set(spec.id, e);
      }
      e.spec = spec; e.dims = dims;
      this.positionEntry(e, frameMode);
    }
    for (const [id, e] of this.entries) {
      if (!keep.has(id)) { this.scene.remove(e.group); disposeFrameGroup(e.group); this.entries.delete(id); }
    }
    this.buildEnv(project, frameMode);
    this.updateOutline(project);
    const key = frameMode ? `f:${[...keep][0] ?? ''}:${[...this.entries.values()][0]?.sig ?? ''}` : this.rs ? `r:${this.rs.sig}` : `w:${this.envSig}`;
    if (key !== this.fitKey) { this.fitKey = key; this.setView(this.view, true); }
  }

  /** The stored room photo (key as in RoomSetup.photo.key), or null when it isn't loaded. */
  setRoomPhoto(photo: { key: string; canvas: HTMLCanvasElement } | null): void {
    this.photo = photo;
    if (this.project) this.update(this.project, this.dimsById);
  }

  /** The occlusion mask (white = foreground), drawn over the frames in the photo view; null removes it. */
  setForeground(mask: { key: string; canvas: HTMLCanvasElement } | null): void {
    this.foreground.setMask(mask);
  }

  setView(v: ViewName, instant = false): void {
    const wasPhoto = this.photoView();
    this.view = v;
    this.controls.enabled = v === 'orbit';
    if (this.project && this.project.mode !== 'frame') this.buildEnv(this.project, false);
    if (wasPhoto !== this.photoView()) this.resize(false);
    if (v !== 'photo' || !this.rs) this.setLens(FOV, this.camera.aspect);
    if (v === 'orbit') {
      // keep the camera and its current look-at target exactly as they are
      this.tween = null;
      return;
    }
    if (this.rs) { this.setRoomView(this.rs, v, instant); return; }
    const { center, w, h } = this.subject();
    const yaw = v === 'angle' ? (35 * Math.PI) / 180 : 0;
    const pitch = v === 'angle' ? (10 * Math.PI) / 180 : 0;
    const dir = new THREE.Vector3(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));
    // turned 35 degrees, the near edge looms larger than the flat fit allows for, so step back a little
    const dist = this.fitDistance(w, h) * (v === 'angle' ? 1.15 : 1);
    const toPos = center.clone().addScaledVector(dir, dist);
    this.moveCamera(toPos, center, instant);
  }

  private setRoomView(rs: RoomScene, v: ViewName, instant: boolean): void {
    if (v === 'photo') {
      const t = threeCameraFrom(rs.cam);
      this.tween = null;
      this.camera.position.copy(t.position); this.camera.quaternion.copy(t.quaternion);
      this.setLens(t.fov, t.aspect);
      // something sensible to orbit around if the user switches to orbit from here
      this.controls.target.copy(t.position).add(new THREE.Vector3(0, 0, -100).applyQuaternion(t.quaternion));
      return;
    }
    const pose = roomViewPose(v === 'left' || v === 'right' ? v : 'corner', rs.room, this.camera.fov, this.camera.aspect);
    this.moveCamera(pose.position, pose.target, instant);
  }

  private moveCamera(toPos: THREE.Vector3, center: THREE.Vector3, instant: boolean): void {
    if (instant) {
      this.camera.position.copy(toPos);
      this.controls.target.copy(center);
      this.camera.lookAt(center);
      this.tween = null;
    } else {
      this.tween = { t0: performance.now(), fromPos: this.camera.position.clone(), toPos, fromTarget: this.controls.target.clone(), toTarget: center };
    }
  }

  /** The picture as a PNG data URL, without the selection outline (it is a UI marker, not part of the design). */
  exportPng(): string {
    const shown = this.outline.visible;
    this.outline.visible = false;
    try {
      this.renderer.render(this.scene, this.camera);
      this.renderForeground();
      return this.renderer.domElement.toDataURL('image/png');
    } finally {
      this.outline.visible = shown;
      this.renderer.render(this.scene, this.camera);
      this.renderForeground();
    }
  }

  dispose(): void {
    this.renderer.setAnimationLoop(null);
    this.ro.disconnect();
    const el = this.renderer.domElement;
    el.removeEventListener('pointerdown', this.onDown);
    el.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onUp);
    this.controls.dispose();
    for (const e of this.entries.values()) { this.scene.remove(e.group); disposeFrameGroup(e.group); }
    this.entries.clear();
    this.clearEnv();
    this.disposeTextures();
    this.foreground.dispose();
    this.outline.geometry.dispose();
    (this.outline.material as THREE.Material).dispose();
    this.renderer.dispose();
    el.remove();
  }

  // ---- internals ----

  private positionEntry(e: Entry, frameMode: boolean): void {
    e.group.rotation.y = 0;
    if (frameMode || !this.project) { e.group.position.set(0, 0, 0); return; }
    if (this.rs) {
      const { room } = this.rs, w = roomWallOf(e.spec);
      const c = clampPlacement(e.spec.placement, e.dims.outer, wallSize(w, room));
      e.group.position.set(...wallToWorld(w, c.x, c.y, room));
      e.group.rotation.y = wallFrame(w, room).rotationY;
      return;
    }
    const wall = this.project.wall;
    e.group.position.copy(placementToWorld(clampPlacement(e.spec.placement, e.dims.outer, wall), wall));
  }

  private subject(): { center: THREE.Vector3; w: number; h: number } {
    const p = this.project;
    if (!p || p.mode !== 'frame') {
      const wall = p?.wall ?? { width: 120, height: 96 };
      return { center: new THREE.Vector3(0, wall.height / 2, 0), w: wall.width, h: wall.height };
    }
    const e = [...this.entries.values()][0];
    if (!e) return { center: new THREE.Vector3(), w: 24, h: 28 };
    return { center: new THREE.Vector3(0, 0, e.spec.moulding.depth / 2), w: e.dims.outer.width, h: e.dims.outer.height };
  }

  private fitDistance(w: number, h: number): number {
    return fitDistance(w, h, this.camera.fov, this.camera.aspect);
  }

  private setLens(fov: number, aspect: number): void {
    if (this.camera.fov === fov && this.camera.aspect === aspect) return;
    this.camera.fov = fov; this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  private photoView(): boolean { return this.view === 'photo' && this.rs !== null; }

  private roomScene(p: Project): RoomScene | null {
    const room = p.room, photo = this.photo;
    if (p.mode !== 'room' || !room || !photo || photo.key !== room.photo.key) return null;
    const sig = JSON.stringify(room);
    if (this.rs?.sig === sig) return this.rs;
    const r = solveProjectRoom(room);
    return r.ok ? { room: { wallHeight: room.wallHeight, leftWidth: room.leftWidth, rightWidth: room.rightWidth }, cam: r.camera, sig } : null;
  }

  private wallTextures(rs: RoomScene): WallTextures {
    if (this.tex?.sig !== rs.sig) {
      this.disposeTextures();
      this.tex = { sig: rs.sig, t: this.photo ? makeWallTextures(this.photo.canvas, rs.cam, rs.room) : { left: null, right: null } };
    }
    return this.tex.t;
  }

  private disposeTextures(): void {
    this.tex?.t.left?.dispose(); this.tex?.t.right?.dispose(); this.tex = null;
  }

  private clearEnv(): void {
    for (const c of [...this.env.children]) { this.env.remove(c); disposeObject(c); }
    if (this.scene.background instanceof THREE.Texture) this.scene.background.dispose();
    this.scene.background = null;
  }

  private buildEnv(project: Project, frameMode: boolean): void {
    const rs = frameMode ? null : this.rs;
    const sig = frameMode ? 'frame' : rs ? JSON.stringify(['room', rs.sig, this.photoView()]) : JSON.stringify([project.wall]);
    if (sig === this.envSig) return;
    this.envSig = sig;
    this.clearEnv();
    if (!rs) this.disposeTextures();
    if (rs) {
      this.scene.background = this.photoView() && this.photo ? srgbTexture(this.photo.canvas) : new THREE.Color(0xdadde2);
      this.env.add(buildRoomEnv(rs.room, this.wallTextures(rs), this.photoView()));
      aimRoomLight(this.light, rs.room);
    } else if (frameMode) {
      this.scene.background = backdrop();
      this.light.position.set(-30, 40, 50);
      this.light.target.position.set(0, 0, 0);
      this.light.shadow.camera.left = this.light.shadow.camera.bottom = -40;
      this.light.shadow.camera.right = this.light.shadow.camera.top = 40;
    } else {
      const { width: W, height: H, color } = project.wall;
      this.scene.background = new THREE.Color(0xdadde2);
      const wall = new THREE.Mesh(new THREE.PlaneGeometry(W, H), new THREE.MeshStandardMaterial({ color, roughness: 0.95 }));
      wall.position.set(0, H / 2, 0);
      wall.receiveShadow = true;
      const floor = new THREE.Mesh(new THREE.PlaneGeometry(W, 2 * W), new THREE.MeshStandardMaterial({ color: 0x8c8780, roughness: 0.9 }));
      floor.rotation.x = -Math.PI / 2;
      floor.position.set(0, 0, W);
      floor.receiveShadow = true;
      const base = new THREE.Mesh(new THREE.BoxGeometry(W, 4, 0.5), new THREE.MeshStandardMaterial({ color: 0xf2f0ec, roughness: 0.6 }));
      base.position.set(0, 2, 0.25);
      base.receiveShadow = true;
      this.env.add(wall, floor, base);
      this.light.position.set(-W * 0.5, H * 1.3, W * 0.7);
      this.light.target.position.set(0, H / 2, 0);
      const cam = this.light.shadow.camera;
      cam.left = -W * 0.7; cam.right = W * 0.7; cam.top = H * 0.8; cam.bottom = -H * 0.8;
      cam.near = 1; cam.far = W * 3;
    }
    this.light.target.updateMatrixWorld();
    this.light.shadow.camera.updateProjectionMatrix();
  }

  private updateOutline(project: Project): void {
    const e = project.selectedFrameId ? this.entries.get(project.selectedFrameId) : undefined;
    if (!e) { this.outline.visible = false; return; }
    const hw = e.dims.outer.width / 2 + 0.1, hh = e.dims.outer.height / 2 + 0.1;
    this.outline.geometry.dispose();
    this.outline.geometry = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-hw, -hh, 0), new THREE.Vector3(hw, -hh, 0), new THREE.Vector3(hw, hh, 0), new THREE.Vector3(-hw, hh, 0),
    ]);
    this.outline.quaternion.copy(e.group.quaternion);
    this.outline.position.copy(e.group.position).add(new THREE.Vector3(0, 0, e.spec.moulding.depth + 0.05).applyQuaternion(e.group.quaternion));
    this.outline.visible = true;
  }

  private resize(refit = true): void {
    const cw = Math.max(this.container.clientWidth, 1), ch = Math.max(this.container.clientHeight, 1);
    let w = cw, h = ch;
    const el = this.renderer.domElement;
    if (this.rs && this.photoView()) {
      // letterbox: the largest rectangle with the photo's aspect, centered in the stage
      const a = this.rs.cam.imageWidth / this.rs.cam.imageHeight;
      if (cw / ch > a) w = Math.max(Math.round(ch * a), 1); else h = Math.max(Math.round(cw / a), 1);
      el.style.marginLeft = `${Math.floor((cw - w) / 2)}px`; el.style.marginTop = `${Math.floor((ch - h) / 2)}px`;
      this.renderer.setSize(w, h);
      this.setLens(this.camera.fov, a);
    } else {
      el.style.marginLeft = el.style.marginTop = '';
      this.renderer.setSize(w, h);
      this.setLens(this.camera.fov, w / h);
    }
    // the fit distance depends on the aspect, so a fixed view re-fits when the stage changes size
    if (refit && this.view !== 'orbit' && !this.drag) this.setView(this.view, true);
  }

  private tick = (): void => {
    if (this.tween) {
      const k = Math.min((performance.now() - this.tween.t0) / TWEEN_MS, 1);
      const s = k * k * (3 - 2 * k);
      this.camera.position.lerpVectors(this.tween.fromPos, this.tween.toPos, s);
      this.controls.target.lerpVectors(this.tween.fromTarget, this.tween.toTarget, s);
      this.camera.lookAt(this.controls.target);
      if (k >= 1) this.tween = null;
    }
    if (this.controls.enabled) this.controls.update();
    this.renderer.render(this.scene, this.camera);
    this.renderForeground();
  };

  /** Photo again, through the mask, over the frames. The canvas is the photo rectangle, so NDC -1..1 lines up. */
  private renderForeground(): void {
    const bg = this.scene.background;
    if (!foregroundPassNeeded(this.view, this.rs !== null, this.foreground.hasMask) || !(bg instanceof THREE.Texture)) return;
    this.foreground.setPhoto(bg);
    const auto = this.renderer.autoClear;
    this.renderer.autoClear = false;
    try { this.renderer.render(this.foreground.scene, this.foreground.camera); } finally { this.renderer.autoClear = auto; }
  }

  private pointerRay(ev: PointerEvent): void {
    const r = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
  }

  private rayArgs(): [Vec3, Vec3] {
    const { origin: o, direction: d } = this.raycaster.ray;
    return [[o.x, o.y, o.z], [d.x, d.y, d.z]];
  }

  private onDown = (ev: PointerEvent): void => {
    if (!this.project) return;
    this.pointerRay(ev);
    for (const [id, e] of this.entries) {
      if (this.raycaster.intersectObject(e.group, true).length === 0) continue;
      this.onSelect(id);
      if (this.project.mode !== 'frame') {
        if (this.rs) {
          const wall = roomWallOf(e.spec), { room } = this.rs;
          // a straight-on wall view only drags frames on its own wall (selecting still works)
          if ((this.view === 'left' || this.view === 'right') && this.view !== wall) return;
          const hit = pickDragWall(...this.rayArgs(), room, [wall]);
          if (hit) {
            // offset from the rendered (clamped) position, not the raw stored one
            const pl = clampPlacement(e.spec.placement, e.dims.outer, wallSize(wall, room));
            this.drag = { id, room: { wall, dx: pl.x - hit.x, dy: pl.y - hit.y } };
            this.controls.enabled = false;
          }
        } else {
          const hit = this.raycaster.ray.intersectPlane(this.plane, new THREE.Vector3());
          if (hit) {
            this.drag = { id, offset: e.group.position.clone().sub(hit), plane: this.plane };
            this.controls.enabled = false;
          }
        }
      }
      return;
    }
  };

  private onPointerMove = (ev: PointerEvent): void => {
    if (!this.drag || !this.project) return;
    const e = this.entries.get(this.drag.id);
    if (!e) return;
    this.pointerRay(ev);
    if ('room' in this.drag) {
      if (!this.rs) return;
      const { room } = this.rs, d = this.drag.room;
      // photo, corner and orbit views let a frame cross the corner; a straight-on wall view stays on its wall
      const allowed: RoomWall[] = this.view === 'left' || this.view === 'right' ? [this.view] : ['left', 'right'];
      const hit = pickDragWall(...this.rayArgs(), room, allowed);
      if (!hit) return;
      if (hit.wall !== d.wall) { d.wall = hit.wall; d.dx = 0; }
      const c = clampPlacement({ x: hit.x + d.dx, y: hit.y + d.dy }, e.dims.outer, wallSize(d.wall, room));
      this.onMove(this.drag.id, { ...c, wall: d.wall });
      return;
    }
    const hit = this.raycaster.ray.intersectPlane(this.drag.plane, new THREE.Vector3());
    if (!hit) return;
    const w = hit.add(this.drag.offset), wall = this.project.wall;
    this.onMove(this.drag.id, clampPlacement({ x: w.x + wall.width / 2, y: w.y }, e.dims.outer, wall));
  };

  private onUp = (): void => {
    if (!this.drag) return;
    this.drag = null;
    this.controls.enabled = this.view === 'orbit';
  };
}
