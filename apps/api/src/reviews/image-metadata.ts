/**
 * Removes metadata (EXIF incl. GPS location, XMP, IPTC, comments, text chunks) from customer photos
 * BEFORE they leave our server. Pure byte surgery: pixels are never decoded or altered.
 *
 * JPEG keeps only what is needed to display the image correctly: JFIF (APP0), the ICC colour
 * profile (APP2) and Adobe colour transform (APP14). If the photo had an EXIF orientation, a
 * minimal EXIF block containing ONLY that orientation is written back, so phone photographs are
 * not shown sideways. Cloudinary then re-encodes the image on upload, which removes that too.
 */

export type ReviewImageType = 'jpeg' | 'png' | 'webp';

export function sniffReviewImage(buf: Buffer): ReviewImageType | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])))
    return 'png';
  if (
    buf.subarray(0, 4).toString('latin1') === 'RIFF' &&
    buf.subarray(8, 12).toString('latin1') === 'WEBP'
  )
    return 'webp';
  return null;
}

export class MalformedImageError extends Error {}

/** Reads the EXIF orientation (1-8) from an APP1 Exif payload, if present. */
function exifOrientation(app1: Buffer): number | null {
  if (app1.subarray(0, 6).toString('latin1') !== 'Exif\0\0') return null;
  const t = app1.subarray(6);
  if (t.length < 8) return null;
  const le = t.subarray(0, 2).toString('latin1') === 'II';
  const u16 = (o: number) => (le ? t.readUInt16LE(o) : t.readUInt16BE(o));
  const u32 = (o: number) => (le ? t.readUInt32LE(o) : t.readUInt32BE(o));
  try {
    const ifd = u32(4);
    const n = u16(ifd);
    for (let i = 0; i < n; i++) {
      const e = ifd + 2 + i * 12;
      if (u16(e) === 0x0112) {
        const v = u16(e + 8);
        return v >= 1 && v <= 8 ? v : null;
      }
    }
  } catch {
    return null;
  }
  return null;
}

/** APP1 segment holding nothing but an orientation tag (big-endian TIFF, one IFD entry). */
function orientationOnlyApp1(orientation: number): Buffer {
  const tiff = Buffer.alloc(26);
  tiff.write('MM', 0, 'latin1');
  tiff.writeUInt16BE(42, 2);
  tiff.writeUInt32BE(8, 4); // IFD0 offset
  tiff.writeUInt16BE(1, 8); // one entry
  tiff.writeUInt16BE(0x0112, 10); // Orientation
  tiff.writeUInt16BE(3, 12); // SHORT
  tiff.writeUInt32BE(1, 14); // count
  tiff.writeUInt16BE(orientation, 18); // value (left-justified in the 4-byte field)
  tiff.writeUInt32BE(0, 22); // no next IFD
  const payload = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]);
  const head = Buffer.from([0xff, 0xe1, 0, 0]);
  head.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([head, payload]);
}

function stripJpeg(buf: Buffer): Buffer {
  const keep: Buffer[] = [buf.subarray(0, 2)];
  let orientation: number | null = null;
  let i = 2;
  while (i < buf.length) {
    if (buf[i] !== 0xff) throw new MalformedImageError('Bad JPEG marker');
    const marker = buf[i + 1]!;
    if (marker === 0xff) {
      i++; // fill byte
      continue;
    }
    // Start of scan: the rest is image data.
    if (marker === 0xda) {
      keep.push(buf.subarray(i));
      break;
    }
    if (marker === 0xd9) {
      keep.push(buf.subarray(i, i + 2));
      break;
    }
    if (i + 4 > buf.length) throw new MalformedImageError('Truncated JPEG');
    const len = buf.readUInt16BE(i + 2);
    if (len < 2 || i + 2 + len > buf.length)
      throw new MalformedImageError('Truncated JPEG segment');
    const seg = buf.subarray(i, i + 2 + len);
    const payload = buf.subarray(i + 4, i + 2 + len);
    const isApp = marker >= 0xe0 && marker <= 0xef;
    if (marker === 0xe1) {
      orientation ??= exifOrientation(payload);
    } else if (marker === 0xfe) {
      // comment: dropped
    } else if (!isApp || marker === 0xe0 || marker === 0xee) {
      keep.push(seg);
    } else if (marker === 0xe2 && payload.subarray(0, 12).toString('latin1') === 'ICC_PROFILE\0') {
      keep.push(seg);
    }
    i += 2 + len;
  }
  if (orientation && orientation !== 1) keep.splice(1, 0, orientationOnlyApp1(orientation));
  return Buffer.concat(keep);
}

const PNG_DROP = new Set(['eXIf', 'tEXt', 'zTXt', 'iTXt', 'tIME']);

function stripPng(buf: Buffer): Buffer {
  const keep: Buffer[] = [buf.subarray(0, 8)];
  let i = 8;
  while (i + 12 <= buf.length) {
    const len = buf.readUInt32BE(i);
    const type = buf.subarray(i + 4, i + 8).toString('latin1');
    const end = i + 12 + len;
    if (end > buf.length) throw new MalformedImageError('Truncated PNG chunk');
    if (!PNG_DROP.has(type)) keep.push(buf.subarray(i, end));
    i = end;
    if (type === 'IEND') break;
  }
  return Buffer.concat(keep);
}

function stripWebp(buf: Buffer): Buffer {
  const chunks: Buffer[] = [];
  let i = 12;
  while (i + 8 <= buf.length) {
    const type = buf.subarray(i, i + 4).toString('latin1');
    const len = buf.readUInt32LE(i + 4);
    const end = i + 8 + len + (len % 2);
    if (i + 8 + len > buf.length) throw new MalformedImageError('Truncated WebP chunk');
    if (type !== 'EXIF' && type !== 'XMP ') {
      let chunk = Buffer.from(buf.subarray(i, Math.min(end, buf.length)));
      if (type === 'VP8X' && chunk.length > 8) {
        chunk = Buffer.from(chunk);
        chunk[8] = chunk[8]! & ~(0x08 | 0x04); // clear EXIF and XMP flags
      }
      chunks.push(chunk);
    }
    i = end;
  }
  const body = Buffer.concat(chunks);
  const head = Buffer.alloc(12);
  head.write('RIFF', 0, 'latin1');
  head.writeUInt32LE(body.length + 4, 4);
  head.write('WEBP', 8, 'latin1');
  return Buffer.concat([head, body]);
}

export function stripImageMetadata(buf: Buffer, type: ReviewImageType): Buffer {
  switch (type) {
    case 'jpeg':
      return stripJpeg(buf);
    case 'png':
      return stripPng(buf);
    case 'webp':
      return stripWebp(buf);
  }
}

/** True if any well-known metadata container remains (used by tests and verification). */
export function hasLocationMetadata(buf: Buffer): boolean {
  const s = buf.toString('latin1');
  // GPS IFD pointer tag 0x8825 inside an Exif block, or XMP/IPTC containers.
  return (
    /Exif\0\0[\s\S]*(\x88\x25|\x25\x88)/.test(s) ||
    s.includes('http://ns.adobe.com/xap/1.0/') ||
    s.includes('Photoshop 3.0') ||
    s.includes('eXIf')
  );
}
