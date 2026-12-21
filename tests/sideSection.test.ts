import { describe, it, expect } from 'vitest';
import { drawSideSection, sideSectionLayout } from '../src/scene/sideSection';
import { defaultProject } from '../src/model/defaults';
import { computeFrame } from '../src/calc/frameGeometry';

function frame() {
  const f = structuredClone(defaultProject('wall').frames[0]);
  f.art.width = 20; f.art.height = 16;
  f.mat.enabled = true; f.mat.reveal = 3; f.mat.revealBottom = 3; f.mat.overlap = 0.125;
  f.glass.enabled = true;
  f.moulding.faceWidth = 1.5; f.moulding.depth = 1; f.moulding.rabbetWidth = 0.375; f.moulding.rabbetDepth = null;
  f.clearance = 0.0625;
  return f;
}

describe('side section layout', () => {
  it('stacks glass, mat, art and backing from the front, starting against the rabbet lip', () => {
    const f = frame();
    const d = computeFrame(f);
    const L = sideSectionLayout(f, d);
    expect(L.layers.map((l) => l.name)).toEqual(['glass', 'mat', 'art', 'backing']);
    expect(L.layers[0].x[0]).toBeCloseTo(f.moulding.depth - d.rabbetDepth, 9);
    for (let i = 1; i < L.layers.length; i++) expect(L.layers[i].x[0]).toBeCloseTo(L.layers[i - 1].x[1], 9);
    const back = L.layers[3].x[1];
    expect(back - (f.moulding.depth - d.rabbetDepth)).toBeCloseTo(d.stack, 9);
    expect(back).toBeLessThanOrEqual(f.moulding.depth + 1e-9); // fits inside the rabbet
  });

  it('the package starts one clearance in from the rabbet wall, and the mat stops at its window', () => {
    const f = frame();
    f.mat.reveal = 0.25; f.mat.revealBottom = 0.25; // a narrow reveal keeps the window in the drawn part
    const d = computeFrame(f);
    const L = sideSectionLayout(f, d);
    const top = (poly: [number, number][]) => Math.min(...poly.map((p) => p[1]));
    const rim = f.moulding.faceWidth - f.moulding.rabbetWidth;
    expect(top(L.layers[0].poly)).toBeCloseTo(rim + f.clearance, 9);
    const matU = L.layers[1].poly.map((p) => p[1]);
    // window edge: package edge + (rabbet width − clearance + reveal) = rim + rabbet width + reveal
    expect(Math.max(...matU.slice(2))).toBeGreaterThan(Math.min(...matU.slice(2)));
    expect(L.layers[1].poly[3][1]).toBeCloseTo(f.moulding.faceWidth + f.mat.reveal, 9);
    // the art shows from one overlap above the window edge
    expect(top(L.layers[2].poly)).toBeCloseTo(f.moulding.faceWidth + f.mat.reveal - f.mat.overlap, 9);
  });

  it('a wide reveal: the mat runs to the break and the art is marked as lower down', () => {
    const f = frame(); // 3" reveal
    const L = sideSectionLayout(f, computeFrame(f));
    const matU = L.layers[1].poly.map((p) => p[1]);
    expect(Math.max(...matU)).toBeCloseTo(L.uEnd, 9);
    expect(L.layers[2].poly).toEqual([]);
    expect(L.layers[2].label).toBe('Art (lower)');
  });

  it('leaves out glass and mat when they are off', () => {
    const f = frame();
    f.glass.enabled = false; f.mat.enabled = false;
    const L = sideSectionLayout(f, computeFrame(f));
    expect(L.layers.map((l) => l.name)).toEqual(['art', 'backing']);
  });

  it('draws the profile, each layer, the labels and which side is the front', () => {
    const f = frame();
    const L = sideSectionLayout(f, computeFrame(f));
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    drawSideSection(svg, L, { x0: L.fit.x0, u0: L.fit.u0, scale: 100 }, 260, 230);
    expect(svg.querySelectorAll('polygon').length).toBe(4); // profile, glass, mat, backing: the art is lower down
    expect([...svg.querySelectorAll('.side-label')].map((t) => t.textContent)).toEqual(['Glass', 'Mat', 'Art (lower)', 'Backing']);
    expect(svg.textContent).toContain('Front');
    expect(svg.textContent).toContain('Back (wall)');
    expect(svg.querySelector('.side-caption')!.textContent).toMatch(/^Stack .+ in a .+ rabbet$/);
  });
});
