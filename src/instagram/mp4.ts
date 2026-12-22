/**
 * Reading an MP4 or MOV file's own header: what it is, how long, how big, and where its header sits.
 *
 * Shared by the Instagram queue and the Bluesky and Threads queue, so it has no imports and no side
 * effects (the Instagram queue module creates its tables when loaded, which is why these are not there).
 * Nothing here decodes video. It walks the file's boxes, which is enough to hold a file to a platform's
 * published limits before anyone approves it.
 */

/** An ISO base media file (MP4, MOV) has an `ftyp` box first. */
export const isMp4 = (buf: Uint8Array): boolean => buf.length >= 12 && buf[4] === 0x66 && buf[5] === 0x74 && buf[6] === 0x79 && buf[7] === 0x70;
/** A QuickTime movie's major brand is "qt  ". Served as video/quicktime and named .mov; every other brand is an MP4. */
export const isQuickTime = (buf: Uint8Array): boolean => isMp4(buf) && String.fromCharCode(buf[8], buf[9], buf[10], buf[11]) === "qt  ";
/** The type a hosted video must be served as, read off its bytes. */
export const videoContentType = (buf: Uint8Array): string => (isQuickTime(buf) ? "video/quicktime" : "video/mp4");

/**
 * Length in seconds from an MP4's movie header (`moov` > `mvhd`), or null when there is none. The `moov` box can sit
 * after the media data when the file was not made "fast start", so the whole buffer is walked, box by box.
 */
export const mp4Seconds = (buf: Uint8Array): null | number => {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const name = (at: number): string => String.fromCharCode(buf[at], buf[at + 1], buf[at + 2], buf[at + 3]);
  const walk = (from: number, to: number): null | number => {
    let i = from;
    while (i + 8 <= to) {
      let size = view.getUint32(i);
      let head = 8;
      if (size === 1) {
        if (i + 16 > to) return null;
        size = Number(view.getBigUint64(i + 8));
        head = 16;
      } else if (size === 0) size = to - i;
      if (size < head || i + size > to) return null;
      const type = name(i + 4);
      if (type === "moov") return walk(i + head, i + size);
      if (type === "mvhd") {
        const v = buf[i + head];
        const at = i + head + (v === 1 ? 20 : 12);
        if (at + (v === 1 ? 12 : 8) > i + size) return null;
        const scale = view.getUint32(at);
        const length = v === 1 ? Number(view.getBigUint64(at + 4)) : view.getUint32(at + 4);
        return scale > 0 ? length / scale : null;
      }
      i += size;
    }
    return null;
  };
  return walk(0, buf.length);
};

/**
 * Whether the `moov` box comes before the media (`mdat`), as Meta requires of a Reel: a "fast start" file. Null when
 * either is missing, which the length check already reports.
 */
export const mp4MoovFirst = (buf: Uint8Array): boolean | null => {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let i = 0;
  while (i + 8 <= buf.length) {
    let size = view.getUint32(i);
    if (size === 1 && i + 16 <= buf.length) size = Number(view.getBigUint64(i + 8));
    else if (size === 0) size = buf.length - i;
    const type = String.fromCharCode(buf[i + 4], buf[i + 5], buf[i + 6], buf[i + 7]);
    if (type === "moov") return true;
    if (type === "mdat") return false;
    if (size < 8) return null;
    i += size;
  }
  return null;
};

/**
 * Width and height as shown, from the first track that has a size (`moov` > `trak` > `tkhd`), or null. A phone's
 * portrait video is stored sideways with a rotation in the track's matrix, so a quarter turn swaps the two.
 */
export const mp4Dimensions = (buf: Uint8Array): null | { height: number; width: number } => {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const name = (at: number): string => String.fromCharCode(buf[at], buf[at + 1], buf[at + 2], buf[at + 3]);
  const walk = (from: number, to: number): null | { height: number; width: number } => {
    let i = from;
    while (i + 8 <= to) {
      let size = view.getUint32(i);
      let head = 8;
      if (size === 1) {
        if (i + 16 > to) return null;
        size = Number(view.getBigUint64(i + 8));
        head = 16;
      } else if (size === 0) size = to - i;
      if (size < head || i + size > to) return null;
      const type = name(i + 4);
      if (type === "moov" || type === "trak") {
        const found = walk(i + head, i + size);
        if (found || type === "moov") return found;
      } else if (type === "tkhd") {
        // Version 0 has 32-bit times and version 1 64-bit, which moves the matrix and the size after it.
        const matrix = i + head + (buf[i + head] === 1 ? 52 : 40);
        if (matrix + 44 > i + size) return null;
        const width = view.getUint32(matrix + 36) / 65536;
        const height = view.getUint32(matrix + 40) / 65536;
        if (width >= 1 && height >= 1) {
          const turned = view.getInt32(matrix) === 0 && view.getInt32(matrix + 4) !== 0;
          return turned ? { height: Math.round(width), width: Math.round(height) } : { height: Math.round(height), width: Math.round(width) };
        }
      }
      i += size;
    }
    return null;
  };
  return walk(0, buf.length);
};
