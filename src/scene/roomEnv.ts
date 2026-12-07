import * as THREE from 'three';
import type { RoomCamera } from '../calc/calibration';
import { wallFrame, wallSize, type RoomDims, type RoomWall } from '../calc/roomGeometry';
import { unwarpWall, wallTextureScale } from '../calc/unwarp';

const OUTSIDE: [number, number, number] = [207, 204, 198];
const FLOOR = 0x8c8780;
const WALLS: RoomWall[] = ['left', 'right'];

export type WallTextures = { left: THREE.Texture | null; right: THREE.Texture | null };

export function srgbTexture(canvas: HTMLCanvasElement): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Straight-on images of both walls, cut from the photo with the solved camera. */
export function makeWallTextures(photo: HTMLCanvasElement, cam: RoomCamera, room: RoomDims): WallTextures {
  const g = photo.getContext('2d');
  if (!g) return { left: null, right: null };
  const src = g.getImageData(0, 0, photo.width, photo.height);
  const scale = wallTextureScale(room);
  const out: WallTextures = { left: null, right: null };
  for (const wall of WALLS) {
    const img = unwarpWall(src, cam, wall, room, scale, OUTSIDE);
    const c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    const cg = c.getContext('2d');
    if (cg) { const id = cg.createImageData(img.width, img.height); id.data.set(img.data); cg.putImageData(id, 0, 0); }
    out[wall] = srgbTexture(c);
  }
  return out;
}

/**
 * The room corner: two full-size walls and a floor. In photo view the walls only catch
 * shadows (the photo behind them shows the real walls) and the floor is left out.
 */
export function buildRoomEnv(room: RoomDims, textures: WallTextures, photoView: boolean): THREE.Group {
  const group = new THREE.Group();
  for (const wall of WALLS) {
    const { width, height } = wallSize(wall, room);
    const { origin, rotationY } = wallFrame(wall, room);
    const mat = photoView
      ? new THREE.ShadowMaterial({ opacity: 0.25 })
      : new THREE.MeshStandardMaterial({ map: textures[wall], color: textures[wall] ? 0xffffff : 0xcfccc6, roughness: 0.95 });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height), mat);
    mesh.position.set(width / 2, height / 2, 0);
    mesh.receiveShadow = true;
    const holder = new THREE.Group();
    holder.position.set(...origin);
    holder.rotation.y = rotationY;
    holder.add(mesh);
    group.add(holder);
  }
  if (!photoView) {
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(room.rightWidth, room.leftWidth), new THREE.MeshStandardMaterial({ color: FLOOR, roughness: 0.9 }));
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(room.rightWidth / 2, 0, room.leftWidth / 2);
    floor.receiveShadow = true;
    group.add(floor);
  }
  return group;
}

/** A key light up and out in the room, so frames on either wall cast a short shadow down and to the side. */
export function aimRoomLight(light: THREE.DirectionalLight, room: RoomDims): void {
  const { wallHeight: H, leftWidth: L, rightWidth: R } = room;
  const span = Math.max(L, R, H);
  light.position.set(R * 0.9, H * 1.4, L * 0.9);
  light.target.position.set(R / 3, H / 2, L / 3);
  const cam = light.shadow.camera;
  cam.left = cam.bottom = -span;
  cam.right = cam.top = span;
  cam.near = 1; cam.far = span * 4;
  light.target.updateMatrixWorld();
  cam.updateProjectionMatrix();
}
