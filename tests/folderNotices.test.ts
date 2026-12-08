import { describe, it, expect } from 'vitest';
import { skippedNotice } from '../src/ui/folderNotices';

describe('skippedNotice', () => {
  it('review 7: a project that could not be written says so, not that its files could not be read', () => {
    expect(skippedNotice([{ id: 'a', name: 'A', reason: 'write' }]))
      .toBe("Couldn't sync “A” — it couldn't be saved to the folder. The rest are up to date.");
    expect(skippedNotice([{ id: 'a', name: 'A', reason: 'write' }, { id: 'b', name: 'B', reason: 'write' }]))
      .toBe("Couldn't sync “A” and “B” — they couldn't be saved to the folder. The rest are up to date.");
  });

  it('review 7: read and write failures together get one sentence each', () => {
    expect(skippedNotice([{ dir: 'Broken', reason: 'read' }, { id: 'a', name: 'A', reason: 'write' }]))
      .toBe("Couldn't sync folder “Broken” — its files couldn't be read. Couldn't sync “A” — it couldn't be saved to the folder. The rest are up to date.");
  });

  it('read failures keep their wording', () => {
    expect(skippedNotice([{ dir: 'Broken', reason: 'read' }])).toBe("Couldn't sync folder “Broken” — its files couldn't be read. The rest are up to date.");
    expect(skippedNotice([])).toBeNull();
  });
});
