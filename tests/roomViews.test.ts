import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { projectPoint } from '../src/calc/calibration';
import type { Vec3 } from '../src/calc/roomGeometry';
import { roomViewPose, threeCameraFrom } from '../src/scene/roomViews';
import { lookCamera, TRUTH_ROOM } from './helpers/roomCamera';

const W = 2560, H = 1920;
const truth = lookCamera([80, 62, 110], [20, 48, 25], 0.03, 1000, W, H);

describe('threeCameraFrom', () => {
  it('matches projectPoint', () => {
    const t = threeCameraFrom(truth);
    const cam = new THREE.PerspectiveCamera(t.fov, t.aspect, 1, 2000);
    cam.position.copy(t.position);
    cam.quaternion.copy(t.quaternion);
    cam.updateMatrixWorld();
    const pts: Vec3[] = [[0, 92.5, 0], [60, 30, 0], [0, 40, 100]];
    for (const p of pts) {
      const ndc = new THREE.Vector3(...p).project(cam);
      const px = { x: ((ndc.x + 1) / 2) * W, y: ((1 - ndc.y) / 2) * H };
      const want = projectPoint(truth, p)!;
      expect(Math.abs(px.x - want.x)).toBeLessThan(1e-6);
      expect(Math.abs(px.y - want.y)).toBeLessThan(1e-6);
    }
  });
});

describe('roomViewPose', () => {
  it('centers the right view on the right wall, straight on', () => {
    const { position, target } = roomViewPose('right', TRUTH_ROOM, 30, 1.5);
    expect([target.x, target.y, target.z]).toEqual([47, 46.25, 0]);
    expect(position.x).toBeCloseTo(47, 9);
    expect(position.y).toBeCloseTo(46.25, 9);
    expect(position.z).toBeGreaterThan(0);
  });
  it('centers the left view on the left wall, straight on', () => {
    const { position, target } = roomViewPose('left', TRUTH_ROOM, 30, 1.5);
    expect([target.x, target.y, target.z]).toEqual([0, 46.25, 72]);
    expect(position.x).toBeGreaterThan(0);
    expect(position.y).toBeCloseTo(46.25, 9);
    expect(position.z).toBeCloseTo(72, 9);
  });
});
