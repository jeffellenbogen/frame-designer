import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { vi } from 'vitest';
import { buildMiteredBar, mouldingProfile, buildFrameGroup, explodeOffsets, disposeFrameGroup, getArtTexture } from '../src/scene/frameMesh';
import { defaultFrame } from '../src/model/defaults';
import { computeFrame } from '../src/calc/frameGeometry';

function build(mutate?: (f: ReturnType<typeof defaultFrame>) => void) {
  const spec = defaultFrame();
  mutate?.(spec);
  return buildFrameGroup(spec, computeFrame(spec));
}

describe('buildMiteredBar', () => {
  const geo = buildMiteredBar(mouldingProfile(1.5, 0.75, 0.375, 0.46875), 23.75);

  it('has the expected bounding box', () => {
    geo.computeBoundingBox();
    const b = geo.boundingBox!;
    expect(b.min.x).toBeCloseTo(-11.875, 5);
    expect(b.max.x).toBeCloseTo(11.875, 5);
    expect(b.min.y).toBeCloseTo(0, 5);
    expect(b.max.y).toBeCloseTo(1.5, 5);
    expect(b.min.z).toBeCloseTo(0, 5);
    expect(b.max.z).toBeCloseTo(0.75, 5);
  });

  it('has an exact 45 degree miter at the inner edge', () => {
    const p = geo.getAttribute('position');
    let n = 0;
    for (let i = 0; i < p.count; i++) {
      if (Math.abs(p.getY(i) - 1.5) < 1e-6) {
        expect(Math.abs(p.getX(i))).toBeCloseTo(10.375, 5);
        n++;
      }
    }
    expect(n).toBeGreaterThan(0);
  });

  it('is outward wound (positive signed volume equal to the exact volume)', () => {
    const p = geo.getAttribute('position');
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
    let vol = 0;
    for (let i = 0; i < p.count; i += 3) {
      a.fromBufferAttribute(p, i); b.fromBufferAttribute(p, i + 1); c.fromBufferAttribute(p, i + 2);
      vol += a.dot(b.clone().cross(c)) / 6;
    }
    expect(vol).toBeCloseTo(21.31787, 4);
  });
});

describe('buildFrameGroup', () => {
  it('is centered with the outer size', () => {
    const box = new THREE.Box3().setFromObject(build());
    const size = box.getSize(new THREE.Vector3());
    const c = box.getCenter(new THREE.Vector3());
    expect(size.x).toBeCloseTo(23.75, 4);
    expect(size.y).toBeCloseTo(27.75, 4);
    expect(size.z).toBeCloseTo(0.75, 4);
    expect(c.x).toBeCloseTo(0, 4);
    expect(c.y).toBeCloseTo(0, 4);
  });

  it('contains the layer children and glass front at the rabbet depth', () => {
    const g = build();
    for (const n of ['glass', 'mat', 'art', 'backing', 'bar-top', 'bar-right', 'bar-bottom', 'bar-left']) {
      expect(g.getObjectByName(n)).toBeDefined();
    }
    const box = new THREE.Box3().setFromObject(g.getObjectByName('glass')!);
    expect(box.max.z).toBeCloseTo(0.46875, 5);
    expect(new THREE.Box3().setFromObject(g.getObjectByName('backing')!).min.z).toBeGreaterThanOrEqual(0);
  });

  it('omits disabled layers', () => {
    expect(build(f => { f.glass.enabled = false; }).getObjectByName('glass')).toBeUndefined();
    expect(build(f => { f.mat.enabled = false; }).getObjectByName('mat')).toBeUndefined();
  });

  it('explode separates layers along +z', () => {
    const spec = defaultFrame();
    const g = buildFrameGroup(spec, computeFrame(spec), { explode: 1 });
    const zOf = (n: string) => new THREE.Box3().setFromObject(g.getObjectByName(n)!).max.z;
    expect(zOf('glass')).toBeGreaterThan(zOf('mat'));
    expect(zOf('mat')).toBeGreaterThan(zOf('art'));
    expect(zOf('art')).toBeGreaterThan(zOf('backing'));
  });

  it('keeps glass out of the shadow pass and the art from z-fighting or self-shadowing', () => {
    const g = build();
    expect(g.getObjectByName('glass')!.castShadow).toBe(false);
    const art = g.getObjectByName('art') as THREE.Mesh;
    expect(art.castShadow).toBe(false);
    expect(art.receiveShadow).toBe(false);
    expect((art.material as THREE.Material).polygonOffset).toBe(true);
  });

  it('keeps the layers inside the drawn rabbet when the rabbet is wider than the face', () => {
    const spec = defaultFrame();
    spec.moulding.rabbetWidth = 3;
    const dims = computeFrame(spec);
    expect(dims.warnings.some(w => w.code === 'rabbet-too-wide')).toBe(true);
    const g = buildFrameGroup(spec, dims);
    // drawn rabbet is 0.9 of the 1.5 face, so the drawn opening is outer - 2 * 0.15
    const maxW = dims.outer.width - 0.3, maxH = dims.outer.height - 0.3;
    const boxOf = (n: string) => new THREE.Box3().setFromObject(g.getObjectByName(n)!);
    for (const n of ['glass', 'mat', 'art', 'backing']) {
      const size = boxOf(n).getSize(new THREE.Vector3());
      expect(size.x).toBeLessThanOrEqual(maxW + 1e-6);
      expect(size.y).toBeLessThanOrEqual(maxH + 1e-6);
    }
    expect(boxOf('art').getSize(new THREE.Vector3()).x).toBeCloseTo(16, 6);
    expect(boxOf('art').min.z).toBeGreaterThan(boxOf('backing').max.z);
    expect(boxOf('backing').min.z).toBeGreaterThanOrEqual(0);
  });

  it('centers the art on the mat window', () => {
    const g = build(f => { f.mat.revealBottom = 3; });
    const art = new THREE.Box3().setFromObject(g.getObjectByName('art')!).getCenter(new THREE.Vector3());
    expect(art.y).toBeCloseTo(0.25, 6);
    expect(art.x).toBeCloseTo(0, 6);
    const even = new THREE.Box3().setFromObject(build().getObjectByName('art')!).getCenter(new THREE.Vector3());
    expect(even.y).toBeCloseTo(0, 6);
  });

  it('does not throw on an impossible moulding', () => {
    const g = build(f => { f.moulding.rabbetWidth = 1.5; f.moulding.rabbetDepth = 0.75; });
    const box = new THREE.Box3().setFromObject(g);
    for (const v of [...box.min.toArray(), ...box.max.toArray()]) expect(Number.isFinite(v)).toBe(true);
  });
});

describe('texture cache and disposal', () => {
  const url = 'data:image/png;base64,AAAA';
  const withArt = (f: ReturnType<typeof defaultFrame>) => { f.art.imageDataUrl = url; };

  it('reuses the same Texture across builds', () => {
    const a = build(withArt).getObjectByName('art') as THREE.Mesh;
    const b = build(withArt).getObjectByName('art') as THREE.Mesh;
    const ta = (a.material as THREE.MeshStandardMaterial).map;
    expect(ta).toBeTruthy();
    expect(ta).toBe((b.material as THREE.MeshStandardMaterial).map);
  });

  it('disposes geometries but not cached textures', () => {
    const g = build(withArt);
    const bar = g.getObjectByName('bar-top') as THREE.Mesh;
    const geoSpy = vi.spyOn(bar.geometry, 'dispose');
    const texSpy = vi.spyOn(getArtTexture(url), 'dispose');
    disposeFrameGroup(g);
    expect(geoSpy).toHaveBeenCalled();
    expect(texSpy).not.toHaveBeenCalled();
  });
});

describe('explodeOffsets', () => {
  it('moves the backing and each present layer forward, one step apart', () => {
    expect(explodeOffsets([true, true, true, true], 2)).toEqual([8, 6, 4, 2]);
  });
  it('leaves no gap for absent glass and mat', () => {
    expect(explodeOffsets([false, false, true, true], 2)).toEqual([0, 0, 4, 2]);
    expect(explodeOffsets([true, false, true, true], 2)).toEqual([6, 0, 4, 2]);
  });
  it('builds adjacent layers exactly one step apart with glass and mat off', () => {
    const spec = defaultFrame();
    spec.glass.enabled = false; spec.mat.enabled = false;
    const dims = computeFrame(spec);
    const flat = buildFrameGroup(spec, dims), g = buildFrameGroup(spec, dims, { explode: 3 });
    const z = (grp: THREE.Group, n: string) => new THREE.Box3().setFromObject(grp.getObjectByName(n)!).max.z;
    expect(g.getObjectByName('glass')).toBeUndefined();
    expect(z(g, 'art') - z(flat, 'art')).toBeCloseTo(6, 5);
    expect(z(g, 'backing') - z(flat, 'backing')).toBeCloseTo(3, 5);
  });
});
