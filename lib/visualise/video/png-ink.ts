/** How much of a PNG frame is drawn on, for the "frame mostly empty" check. */
import 'server-only';

import { inkShare } from './frames';

export async function pngInkShare(png: Uint8Array): Promise<number> {
  const { default: sharp } = await import('sharp');
  const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return inkShare({ width: info.width, height: info.height, channels: info.channels, data });
}
