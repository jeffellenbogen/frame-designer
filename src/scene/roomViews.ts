import * as THREE from 'three';
import type { RoomCamera } from '../calc/calibration';
import type { RoomDims } from '../calc/roomGeometry';

export type RoomView = 'photo' | 'left' | 'right' | 'corner';

/** How much of the view a fitted subject fills. */
export const FILL = 0.85;

/** Distance at which a w × h subject fills FILL of a camera with this vertical fov (degrees) and aspect. */
export function fitDistance(w: number, h: number, fov: number, aspect: number): number {
  const t = Math.tan((fov * Math.PI) / 360);
  return Math.max(h / FILL / (2 * t), w / FILL / (2 * t * aspect));
}

/**
 * The solved photo camera as a Three.js pose. The calibration camera is computer-vision style
 * (x right, y down, z forward, rotation world → camera); Three.js cameras look down −z with y up,
 * so camera → world is rotationᵀ · diag(1, −1, −1).
 */
export function threeCameraFrom(cam: RoomCamera): { position: THREE.Vector3; quaternion: THREE.Quaternion; fov: number; aspect: number } {
  const r = cam.rotation;
  const m = new THREE.Matrix4().makeBasis(
    new THREE.Vector3(r[0], r[1], r[2]),
    new THREE.Vector3(-r[3], -r[4], -r[5]),
    new THREE.Vector3(-r[6], -r[7], -r[8]),
  );
  return {
    position: new THREE.Vector3(...cam.position),
    quaternion: new THREE.Quaternion().setFromRotationMatrix(m),
    fov: (2 * Math.atan(cam.imageHeight / 2 / cam.focalPx) * 180) / Math.PI,
    aspect: cam.imageWidth / cam.imageHeight,
  };
}

export function roomViewPose(
  view: Exclude<RoomView, 'photo'>, room: RoomDims, fov: number, aspect: number,
): { position: THREE.Vector3; target: THREE.Vector3 } {
  const { wallHeight: H, leftWidth: L, rightWidth: R } = room;
  let target: THREE.Vector3, dir: THREE.Vector3, dist: number;
  if (view === 'right') {
    target = new THREE.Vector3(R / 2, H / 2, 0);
    dir = new THREE.Vector3(0, 0, 1);
    dist = fitDistance(R, H, fov, aspect);
  } else if (view === 'left') {
    target = new THREE.Vector3(0, H / 2, L / 2);
    dir = new THREE.Vector3(1, 0, 0);
    dist = fitDistance(L, H, fov, aspect);
  } else {
    target = new THREE.Vector3(R / 3, H / 2, L / 3);
    dir = new THREE.Vector3(1, 0.25, 1).normalize();
    dist = fitDistance(Math.max(L, R), H, fov, aspect);
  }
  return { position: target.clone().addScaledVector(dir, dist), target };
}
