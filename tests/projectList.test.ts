import { describe, it, expect } from 'vitest';
import { isUsableProject } from '../src/ui/projectList';
import { defaultProject } from '../src/model/defaults';
import { importProject } from '../src/model/store';
import type { Project } from '../src/model/types';

describe('isUsableProject', () => {
  it('accepts a default project', () => {
    expect(isUsableProject(defaultProject('wall'))).toBe(true);
  });

  it('rejects an import whose frames are empty objects', () => {
    const json = JSON.stringify({ ...defaultProject('wall'), frames: [{}] });
    expect(isUsableProject(importProject(json))).toBe(false);
  });

  it('rejects a wall without a finite size', () => {
    const p = defaultProject('wall');
    expect(isUsableProject({ ...p, wall: { color: '#fff' } } as unknown as Project)).toBe(false);
  });
});
