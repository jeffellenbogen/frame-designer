import type { FrameSpec } from './types';
import { typedSlot } from './typed';

/**
 * Sets the other artwork side from `from` so the art keeps the image's proportions. The other side
 * shows the same way `from` was typed (decimal places or fractions). Nothing changes without a ratio.
 */
export function followRatio(f: FrameSpec, from: 'width' | 'height'): void {
  const r = f.art.ratio;
  if (!r) return;
  if (from === 'width') f.art.height = f.art.width / r;
  else f.art.width = f.art.height * r;
  const to = from === 'width' ? 'height' : 'width';
  typedSlot(f, `art.${to}`).set(typedSlot(f, `art.${from}`).get());
}
