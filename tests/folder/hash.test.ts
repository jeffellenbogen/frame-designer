import { describe, it, expect } from 'vitest';
import { sha256 } from '../../src/folder/hash';

describe('sha256', () => {
  const abc = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
  it('hashes a string', async () => expect(await sha256('abc')).toBe(abc));
  it('hashes a blob', async () => expect(await sha256(new Blob(['abc']))).toBe(abc));
});
