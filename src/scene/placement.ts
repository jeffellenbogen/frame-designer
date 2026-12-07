import * as THREE from 'three';
import type { FrameSpec, Project, Size } from '../model/types';
import { roomWallOf } from '../model/room';
import { wallSize } from '../calc/roomGeometry';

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

/** The wall a frame is clamped against: its own room wall in room mode with a room, otherwise the plain wall. */
export function wallSizeFor(project: Project, spec: FrameSpec): Size {
  if (project.mode === 'room' && project.room) return wallSize(roomWallOf(spec), project.room);
  return project.wall;
}
