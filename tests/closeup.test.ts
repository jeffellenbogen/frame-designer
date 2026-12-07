import { describe, it, expect } from 'vitest';
import { SECTION_DEFAULT, SECTION_PITCH, SECTION_YAW, turnSection } from '../src/scene/closeup';

describe('turnSection', () => {
  it('drag left swings toward the rear, drag down looks from higher up', () => {
    const t = turnSection(SECTION_DEFAULT, -50, 25);
    expect(t.yaw).toBeCloseTo(SECTION_DEFAULT.yaw + 20, 5);
    expect(t.pitch).toBeCloseTo(SECTION_DEFAULT.pitch + 10, 5);
  });

  it('can reach a rear view, behind the frame (yaw past 90°)', () => {
    expect(turnSection(SECTION_DEFAULT, -100, 0).yaw).toBeGreaterThan(110);
  });

  it('stops before the cut face turns away, front or rear', () => {
    expect(turnSection(SECTION_DEFAULT, -10000, 0).yaw).toBe(SECTION_YAW[1]);
    expect(turnSection(SECTION_DEFAULT, 10000, 0).yaw).toBe(SECTION_YAW[0]);
    expect(SECTION_YAW[0]).toBeGreaterThan(0);
    expect(SECTION_YAW[1]).toBeLessThan(180);
  });

  it('limits the tilt', () => {
    expect(turnSection(SECTION_DEFAULT, 0, 10000).pitch).toBe(SECTION_PITCH[1]);
    expect(turnSection(SECTION_DEFAULT, 0, -10000).pitch).toBe(SECTION_PITCH[0]);
  });

  it('does not change the default it starts from', () => {
    turnSection(SECTION_DEFAULT, -50, 50);
    expect(SECTION_DEFAULT).toEqual({ yaw: 78, pitch: 10 });
  });
});
