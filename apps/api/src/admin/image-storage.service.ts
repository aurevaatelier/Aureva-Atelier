import { Injectable } from '@nestjs/common';
import { v2 as cloudinary } from 'cloudinary';
import { BusinessError } from '../common/errors';

export interface StoredImage {
  url: string;
  publicId: string;
}

const MAX_BYTES = 12 * 1024 * 1024;

/** Identify the real file type from its first bytes - never trust the client's Content-Type. */
export function sniffImage(buf: Buffer): 'png' | 'jpeg' | 'webp' | null {
  if (
    buf.length > 12 &&
    buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ) {
    return 'png';
  }
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  if (
    buf.length > 12 &&
    buf.subarray(0, 4).toString() === 'RIFF' &&
    buf.subarray(8, 12).toString() === 'WEBP'
  ) {
    return 'webp';
  }
  return null;
}

const DECLARED: Record<string, ReturnType<typeof sniffImage>> = {
  'image/png': 'png',
  'image/jpeg': 'jpeg',
  'image/jpg': 'jpeg',
  'image/webp': 'webp',
};

/**
 * Validates an upload before it goes anywhere: the declared Content-Type must be an allowed image
 * type AND agree with the file's real signature. Catches renamed or mislabelled files (an HTML or
 * SVG file sent as image/png, a PNG labelled as text/html) as well as non-images.
 */
export function assertImageUpload(file: { buffer: Buffer; mimetype: string; size: number }): void {
  if (file.size > MAX_BYTES || file.buffer.length > MAX_BYTES) {
    throw new BusinessError('IMAGE_TOO_LARGE', 'Images must be 12 MB or smaller.', undefined, 413);
  }
  const declared = DECLARED[file.mimetype?.toLowerCase()];
  const actual = sniffImage(file.buffer);
  if (!declared || !actual || declared !== actual) {
    throw new BusinessError('IMAGE_INVALID', 'Upload a PNG, JPEG or WebP image.', undefined, 415);
  }
}

/**
 * Stores product photographs on Cloudinary. Originals are uploaded exactly as received: no
 * eager transformations, and a unique public id so an existing asset is never overwritten.
 * Responsive sizes and formats are produced at delivery time, not by altering the stored file.
 */
@Injectable()
export class ImageStorageService {
  isConfigured(): boolean {
    return !!process.env.CLOUDINARY_URL?.trim().startsWith('cloudinary://');
  }

  async upload(buffer: Buffer, folder: string): Promise<StoredImage> {
    if (!this.isConfigured()) {
      throw new BusinessError(
        'CLOUDINARY_NOT_CONFIGURED',
        'Image storage is not configured. Set CLOUDINARY_URL in the API environment.',
        undefined,
        503,
      );
    }
    if (buffer.length > MAX_BYTES) {
      throw new BusinessError(
        'IMAGE_TOO_LARGE',
        'Images must be 12 MB or smaller.',
        undefined,
        413,
      );
    }
    if (!sniffImage(buffer)) {
      throw new BusinessError('IMAGE_INVALID', 'Upload a PNG, JPEG or WebP image.', undefined, 415);
    }

    // The env var is read after Nest has loaded .env, so configure explicitly.
    const m = /^cloudinary:\/\/([^:]+):([^@]+)@(.+)$/.exec(process.env.CLOUDINARY_URL!.trim());
    if (!m)
      throw new BusinessError(
        'CLOUDINARY_NOT_CONFIGURED',
        'CLOUDINARY_URL is malformed.',
        undefined,
        503,
      );
    cloudinary.config({ api_key: m[1], api_secret: m[2], cloud_name: m[3], secure: true });

    return new Promise<StoredImage>((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream(
        {
          folder,
          resource_type: 'image',
          overwrite: false,
          unique_filename: true,
          use_filename: false,
        },
        (err, res) => {
          if (err || !res) {
            return reject(
              new BusinessError(
                'UPLOAD_FAILED',
                'The image could not be uploaded. Please try again.',
                undefined,
                502,
              ),
            );
          }
          resolve({ url: res.secure_url, publicId: res.public_id });
        },
      );
      stream.end(buffer);
    });
  }
}
