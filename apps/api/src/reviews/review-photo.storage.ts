import { randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { v2 as cloudinary } from 'cloudinary';
import { REVIEW_PHOTO_MAX_BYTES, type ReviewPhotoView } from '@aureva/shared';
import { BusinessError } from '../common/errors';

export const REVIEW_PHOTO_STORAGE = Symbol('REVIEW_PHOTO_STORAGE');

/** Customer photos live apart from catalogue photography (tests use their own folder). */
export const reviewFolder = () => process.env.REVIEW_MEDIA_FOLDER?.trim() || 'aureva/reviews';

export interface StoredReviewPhoto {
  publicId: string;
  width: number;
  height: number;
  bytes: number;
  format: string;
}

export interface ReviewPhotoStorage {
  isConfigured(): boolean;
  /** stores a metadata-free image privately; nothing is publicly reachable afterwards */
  upload(buffer: Buffer): Promise<StoredReviewPhoto>;
  /** signed, size-limited delivery URLs (the private original is never exposed) */
  urls(publicId: string): Pick<ReviewPhotoView, 'thumbUrl' | 'mediumUrl' | 'largeUrl'>;
  /** moves a photo to a new id so every URL handed out before stops working; returns the new id */
  retire(publicId: string): Promise<string>;
  destroy(publicId: string): Promise<void>;
}

const notConfigured = () =>
  new BusinessError(
    'PHOTO_UPLOADS_UNAVAILABLE',
    'Photo uploads are not available right now. You can still submit your review without photos.',
    undefined,
    503,
  );

/** Re-encoding on arrival: caps the stored size and strips any remaining metadata. */
const INCOMING = [{ width: 2400, height: 2400, crop: 'limit', quality: 'auto:good' }];

const SIZES = {
  thumbUrl: [{ width: 320, height: 320, crop: 'fill' }],
  mediumUrl: [{ width: 800, height: 800, crop: 'limit' }],
  largeUrl: [{ width: 1600, height: 1600, crop: 'limit' }],
} as const;

@Injectable()
export class CloudinaryReviewPhotoStorage implements ReviewPhotoStorage {
  private configure(): void {
    const m = /^cloudinary:\/\/([^:]+):([^@]+)@(.+)$/.exec(
      process.env.CLOUDINARY_URL?.trim() ?? '',
    );
    if (!m) throw notConfigured();
    cloudinary.config({ api_key: m[1], api_secret: m[2], cloud_name: m[3], secure: true });
  }

  isConfigured(): boolean {
    return /^cloudinary:\/\/[^:]+:[^@]+@.+$/.test(process.env.CLOUDINARY_URL?.trim() ?? '');
  }

  upload(buffer: Buffer): Promise<StoredReviewPhoto> {
    this.configure();
    if (buffer.length > REVIEW_PHOTO_MAX_BYTES) {
      throw new BusinessError('PHOTO_TOO_LARGE', 'Photos must be 5 MB or smaller.', undefined, 413);
    }
    return new Promise((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream(
        {
          type: 'private',
          resource_type: 'image',
          folder: reviewFolder(),
          public_id: randomBytes(12).toString('hex'),
          overwrite: false,
          transformation: INCOMING,
          allowed_formats: ['jpg', 'png', 'webp'],
        },
        (err, res) => {
          if (err || !res) {
            return reject(
              new BusinessError(
                'PHOTO_UPLOAD_FAILED',
                'The photo could not be uploaded. Please try again.',
                undefined,
                502,
              ),
            );
          }
          resolve({
            publicId: res.public_id,
            width: res.width,
            height: res.height,
            bytes: res.bytes,
            format: res.format,
          });
        },
      );
      stream.end(buffer);
    });
  }

  urls(publicId: string) {
    this.configure();
    const url = (t: readonly object[]) =>
      cloudinary.url(publicId, {
        type: 'private',
        sign_url: true,
        secure: true,
        transformation: [...t, { fetch_format: 'auto', quality: 'auto' }],
      });
    return {
      thumbUrl: url(SIZES.thumbUrl),
      mediumUrl: url(SIZES.mediumUrl),
      largeUrl: url(SIZES.largeUrl),
    };
  }

  async retire(publicId: string): Promise<string> {
    this.configure();
    const next = `${reviewFolder()}/${randomBytes(12).toString('hex')}`;
    await cloudinary.uploader.rename(publicId, next, {
      type: 'private',
      to_type: 'private',
      invalidate: true,
      overwrite: false,
    });
    return next;
  }

  async destroy(publicId: string): Promise<void> {
    this.configure();
    const res = (await cloudinary.uploader.destroy(publicId, {
      type: 'private',
      resource_type: 'image',
      invalidate: true,
    })) as { result?: string };
    // "not found" means it is already gone, which is the goal.
    if (res.result !== 'ok' && res.result !== 'not found') {
      throw new Error(`Cloudinary destroy failed: ${res.result}`);
    }
  }
}
