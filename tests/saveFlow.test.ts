import { describe, it, expect, vi, afterEach } from 'vitest';
import { createSaveFlow, keptOpenMessage, QUOTA_MSG } from '../src/ui/saveFlow';
import { defaultProject } from '../src/model/defaults';
import type { SaveResult } from '../src/model/store';

function setup(results: (SaveResult | null)[]) {
  const project = defaultProject('wall');
  project.name = 'Smith dining room';
  const persist = vi.fn(() => (results.length > 1 ? results.shift()! : results[0]));
  let shown = '';
  const show = vi.fn((t: string) => { shown = t; });
  const hide = vi.fn((match: (t: string) => boolean) => { if (match(shown)) shown = ''; });
  const flow = createSaveFlow({ project: () => project, persist, checkpoint: vi.fn(), show, hide });
  return { project, persist, show, flow, banner: () => shown };
}

afterEach(() => vi.useRealTimers());

describe('createSaveFlow', () => {
  it('schedules a save and flushes it after the delay', () => {
    vi.useFakeTimers();
    const env = setup([{ ok: true }]);
    env.flow.schedule();
    expect(env.flow.pending()).toBe(true);
    vi.advanceTimersByTime(600);
    expect(env.persist).toHaveBeenCalledTimes(1);
    expect(env.flow.pending()).toBe(false);
  });

  it('B9: leaving a project whose browser save fails keeps it open and says so', () => {
    const env = setup([{ ok: false, reason: 'quota' }]);
    env.flow.schedule();
    expect(env.flow.leave()).toBe(false);
    expect(env.banner()).toBe(keptOpenMessage('Smith dining room'));
    expect(env.banner()).toBe("Couldn't save “Smith dining room”, so it's still open. Export it or free space, then try again.");
  });

  it('B9: a save that failed earlier (no save pending now) is tried again before leaving', () => {
    vi.useFakeTimers();
    const env = setup([{ ok: false, reason: 'quota' }]);
    env.flow.schedule();
    vi.advanceTimersByTime(600); // the timer's save failed
    expect(env.banner()).toBe(QUOTA_MSG);
    expect(env.flow.pending()).toBe(false);
    expect(env.flow.leave()).toBe(false);
    expect(env.persist).toHaveBeenCalledTimes(2);
  });

  it('B9: leaving is allowed once the save works, and the error banner clears', () => {
    const env = setup([{ ok: false, reason: 'quota' }, { ok: true }]);
    expect(env.flow.leave()).toBe(false);
    expect(env.flow.leave()).toBe(true);
    expect(env.banner()).toBe('');
  });

  it('leaving with nothing to save is allowed', () => {
    const env = setup([null]);
    expect(env.flow.leave()).toBe(true);
    expect(env.show).not.toHaveBeenCalled();
  });

  it('review 2: failed() is true after a failed save until one works', () => {
    const env = setup([{ ok: false, reason: 'quota' }, { ok: true }]);
    expect(env.flow.failed()).toBe(false);
    env.flow.flush();
    expect(env.flow.failed()).toBe(true);
    env.flow.flush();
    expect(env.flow.failed()).toBe(false);
  });

  it('review 3: beforeReopen saves pending edits first', () => {
    const env = setup([{ ok: true }]);
    env.flow.schedule();
    expect(env.flow.beforeReopen()).toBe(true);
    expect(env.persist).toHaveBeenCalledTimes(1);
    expect(env.flow.pending()).toBe(false);
  });

  it('review 3: beforeReopen refuses when the pending edits could not be saved', () => {
    const env = setup([{ ok: false, reason: 'quota' }]);
    env.flow.schedule();
    expect(env.flow.beforeReopen()).toBe(false);
  });

  it('review 3: beforeReopen with nothing pending saves nothing', () => {
    const env = setup([{ ok: true }]);
    expect(env.flow.beforeReopen()).toBe(true);
    expect(env.persist).not.toHaveBeenCalled();
  });
});
