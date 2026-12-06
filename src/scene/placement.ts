import * as THREE from 'three';
import type { Size } from '../model/types';

function clampAxis(v: number, frame: number, wall: number): number {
  if (frame >= wall) return wall / 2;
  return Math.min(Math.max(v, frame / 2), wall - frame / 2);
}

export function clampPlacement(p: { x: number; y: number }, outer: Size, wall: Size): { x: number; y: number } {
  return { x: clampAxis(p.x, outer.width, wall.width), y: clampAxis(p.y, outer.height, wall.height) };
}

export function placementToWorld(p: { x: number; y: number }, wall: Size): THREE.Vector3 {
  return new THREE.Vector3(p.x - wall.width / 2, p.y, 0);
}
