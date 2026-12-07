import { projectPoint, type RoomCamera } from './calibration';
import { wallSize, wallToWorld, type RoomDims, type RoomWall } from './roomGeometry';

export interface RGBAImage { width: number; height: number; data: Uint8ClampedArray }

// Resamples one wall of the room photo into a straight-on image. Row 0 is the
// top of the wall, column 0 its left edge. Points that fall outside the photo
// or behind the camera get the `outside` colour.
export function unwarpWall(
  src: RGBAImage, cam: RoomCamera, wall: RoomWall, room: RoomDims,
  pxPerInch: number, outside: [number, number, number],
): RGBAImage {
  const size = wallSize(wall, room);
  const width = Math.max(1, Math.round(size.width * pxPerInch));
  const height = Math.max(1, Math.round(size.height * pxPerInch));
  const data = new Uint8ClampedArray(width * height * 4);
  const maxX = src.width - 1, maxY = src.height - 1;
  for (let j = 0; j < height; j++) {
    const wy = size.height - (j + 0.5) / pxPerInch;
    for (let i = 0; i < width; i++) {
      const o = (j * width + i) * 4;
      const p = projectPoint(cam, wallToWorld(wall, (i + 0.5) / pxPerInch, wy, room));
      if (!p || p.x < 0 || p.y < 0 || p.x > maxX || p.y > maxY) {
        data[o] = outside[0]; data[o + 1] = outside[1]; data[o + 2] = outside[2]; data[o + 3] = 255;
        continue;
      }
      const x0 = Math.min(Math.floor(p.x), maxX - 1 < 0 ? 0 : maxX - 1), y0 = Math.min(Math.floor(p.y), maxY - 1 < 0 ? 0 : maxY - 1);
      const x1 = Math.min(x0 + 1, maxX), y1 = Math.min(y0 + 1, maxY);
      const fx = p.x - x0, fy = p.y - y0;
      for (let c = 0; c < 4; c++) {
        const a = src.data[(y0 * src.width + x0) * 4 + c], b = src.data[(y0 * src.width + x1) * 4 + c];
        const d = src.data[(y1 * src.width + x0) * 4 + c], e = src.data[(y1 * src.width + x1) * 4 + c];
        data[o + c] = (a * (1 - fx) + b * fx) * (1 - fy) + (d * (1 - fx) + e * fx) * fy;
      }
    }
  }
  return { width, height, data };
}

export function wallTextureScale(room: RoomDims, maxPx = 2048, maxPerInch = 8): number {
  return Math.min(maxPerInch, maxPx / Math.max(room.leftWidth, room.rightWidth, room.wallHeight));
}
