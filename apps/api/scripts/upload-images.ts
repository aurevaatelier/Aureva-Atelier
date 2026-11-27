/**
 * Uploads the NOOR and AVA product images to Cloudinary and records the URLs in the manifests under prisma/data/.
 *
 *   CLOUDINARY_URL=cloudinary://<key>:<secret>@<cloud_name> npm run images:upload -w @aureva/api
 *
 * Originals are uploaded byte-for-byte: no eager transformations, no overwrite of an existing asset.
 * Optimisation (f_auto, q_auto, resizing) happens at delivery time via URL transformations, so the
 * stored original is always preserved. After uploading, re-run `npm run db:seed` to point the
 * catalogue at the Cloudinary URLs.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { v2 as cloudinary } from 'cloudinary';

interface Entry {
  colour: string;
  view: string;
  kind: 'original' | 'derived-crop';
  source: string;
  cloudinaryPublicId: string;
  cloudinaryUrl: string | null;
}

const repoRoot = resolve(__dirname, '..', '..', '..');
// One manifest per product family (NOOR, AVA, ...).
const manifestPaths = ['noor-images.json', 'ava-images.json', 'eza-images.json', 'nysa-images.json', 'ayra-images.json'].map((f) =>
  join(__dirname, '..', 'prisma', 'data', f),
);

async function main(): Promise<void> {
  if (!process.env.CLOUDINARY_URL) {
    console.error('CLOUDINARY_URL is not set (cloudinary://<api_key>:<api_secret>@<cloud_name>).');
    process.exit(1);
  }
  cloudinary.config({ secure: true });

  for (const manifestPath of manifestPaths) {
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { images: Entry[] };
    for (const img of manifest.images) {
      const res = await cloudinary.uploader.upload(join(repoRoot, img.source), {
        public_id: img.cloudinaryPublicId,
        overwrite: false, // never replace something already stored
        unique_filename: false,
        resource_type: 'image',
        use_filename: false,
        invalidate: false,
      });
      img.cloudinaryUrl = res.secure_url;
      console.log(`${img.kind.padEnd(12)} ${img.cloudinaryPublicId} -> ${res.secure_url}`);
    }
    writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
  }
  console.log('Manifest updated. Run `npm run db:seed -w @aureva/api` to apply.');
}

void main().catch((e) => {
  console.error(e);
  process.exit(1);
});
