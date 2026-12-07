import * as THREE from 'three';

/** The foreground pass runs only in the photo view of a calibrated room, and only when a mask is set. */
export function foregroundPassNeeded(view: string, hasRoom: boolean, hasMask: boolean): boolean {
  return view === 'photo' && hasRoom && hasMask;
}

/**
 * The photo drawn again over the frames, through the occlusion mask (white = foreground).
 * One full-screen plane; the viewport canvas is the photo rectangle, so it lines up exactly.
 */
export class ForegroundOverlay {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private material = new THREE.MeshBasicMaterial({ transparent: true, depthTest: false, depthWrite: false, toneMapped: false });
  private mesh: THREE.Mesh;
  private mask: { key: string; texture: THREE.CanvasTexture } | null = null;

  constructor() {
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material);
    this.mesh.frustumCulled = false;
    this.mesh.position.z = -0.5; // between the near (0) and far (1) planes, not exactly on one
    this.scene.add(this.mesh);
  }

  get hasMask(): boolean { return this.mask !== null; }

  /** A new key replaces (and disposes) the old mask texture; the same key keeps it. */
  setMask(mask: { key: string; canvas: HTMLCanvasElement } | null): void {
    if (!mask) { this.clearMask(); return; }
    if (this.mask?.key === mask.key) return;
    this.clearMask();
    const t = new THREE.CanvasTexture(mask.canvas);
    t.colorSpace = THREE.NoColorSpace;
    t.minFilter = t.magFilter = THREE.LinearFilter;
    t.generateMipmaps = false;
    this.mask = { key: mask.key, texture: t };
    this.material.alphaMap = t;
    this.material.needsUpdate = true;
  }

  /** The photo texture is owned by the viewport (it is also the scene background); only borrowed here. */
  setPhoto(photo: THREE.Texture | null): void {
    if (this.material.map === photo) return;
    this.material.map = photo;
    this.material.needsUpdate = true;
  }

  dispose(): void {
    this.clearMask();
    this.mesh.geometry.dispose();
    this.material.dispose();
  }

  private clearMask(): void {
    this.mask?.texture.dispose();
    this.mask = null;
    this.material.alphaMap = null;
    this.material.needsUpdate = true;
  }
}
