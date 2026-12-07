/**
 * Homepage content management. Cloudinary is MOCKED here (FakeStorage): these tests prove the
 * API's validation, authorisation, draft/publish/rollback and reference rules. Real uploads to
 * Cloudinary are verified separately (scripts/verify-cloudinary-homepage.ts and the browser tests).
 */
import type { HomepageAdminState, PublicHomepage } from '@aureva/shared';
import { defaultHomepageContent } from '@aureva/shared';
import {
  HOMEPAGE_MEDIA_STORAGE,
  videoFolder,
  type HomepageMediaStorage,
  type InspectedVideo,
} from '../src/homepage/homepage-media.storage';
import { auth, createAdmin, createCtx, registerCustomer, resetDb } from './helpers';
import type { TestCtx } from './helpers';

class FakeStorage implements HomepageMediaStorage {
  configured = true;
  seq = 0;
  videos = new Map<string, InspectedVideo>();
  discarded: string[] = [];
  isConfigured() {
    return this.configured;
  }
  async uploadImage(buffer: Buffer) {
    const id = `aureva-atelier/homepage/images/fake${++this.seq}`;
    return {
      publicId: id,
      url: `https://res.cloudinary.com/demo/image/upload/v1/${id}.png`,
      format: 'png',
      bytes: buffer.length,
      width: 1200,
      height: 1600,
    };
  }
  createVideoTicket() {
    const publicId = `${videoFolder()}/${'ab'.repeat(12)}`;
    return {
      publicId,
      uploadUrl: 'https://api.cloudinary.com/v1_1/demo/video/upload',
      fields: { public_id: publicId, timestamp: '1', api_key: 'key', signature: 'sig' },
      maxBytes: 50 * 1024 * 1024,
      expiresAt: new Date().toISOString(),
    };
  }
  async inspectVideo(publicId: string) {
    return this.videos.get(publicId) ?? null;
  }
  async discard(publicId: string) {
    this.discarded.push(publicId);
  }
}

const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(64),
]);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64)]);
const AVIF = Buffer.concat([
  Buffer.from([0, 0, 0, 0x1c]),
  Buffer.from('ftypavif'),
  Buffer.alloc(64),
]);

const video = (publicId: string, over: Partial<InspectedVideo> = {}): InspectedVideo => ({
  publicId,
  url: `https://res.cloudinary.com/demo/video/upload/v1/${publicId}.mp4`,
  format: 'mp4',
  bytes: 5_000_000,
  width: 1920,
  height: 1080,
  durationSec: 12,
  renditionsReady: false,
  renditionsFailed: false,
  ...over,
});

describe('Homepage management', () => {
  let ctx: TestCtx;
  const storage = new FakeStorage();
  let manager: string;
  let support: string;

  beforeAll(async () => {
    ctx = await createCtx([[HOMEPAGE_MEDIA_STORAGE, storage]]);
  });
  afterAll(() => ctx.close());
  beforeEach(async () => {
    await resetDb(ctx.prisma);
    storage.configured = true;
    storage.videos.clear();
    storage.discarded = [];
    await ctx.prisma.shippingMethod.create({
      data: { code: 'STANDARD', name: 'Standard delivery', fee: 5000, freeAboveAmount: 300000 },
    });
    await ctx.prisma.collection.create({
      data: { name: 'Noor', slug: 'noor', isFeatured: true, isActive: true },
    });
    manager = await createAdmin(ctx, 'manager@example.com', 'MANAGER');
    support = await createAdmin(ctx, 'support@example.com', 'SUPPORT');
  });

  const pub = async () =>
    (await ctx.http().get('/api/v1/homepage').expect(200)).body as PublicHomepage;
  const state = async (t = manager) =>
    (await ctx.http().get('/api/v1/admin/homepage').set(auth(t)).expect(200))
      .body as HomepageAdminState;
  const patch = (body: object, t = manager) =>
    ctx.http().patch('/api/v1/admin/homepage').set(auth(t)).send(body);
  /** Publishes the current draft and asserts the status; resolves to the response. */
  const publish = async (status: number, note?: string) => {
    const s = await state();
    return ctx
      .http()
      .post('/api/v1/admin/homepage/publish')
      .set(auth(manager))
      .send({ baseVersion: s.draftVersion, note })
      .expect((r) => {
        if (r.status !== status) throw new Error(`publish ${r.status}: ${JSON.stringify(r.body)}`);
      });
  };
  const upload = (buf: Buffer, mimetype: string, name = 'photo.png') =>
    ctx
      .http()
      .post('/api/v1/admin/homepage/media')
      .set(auth(manager))
      .attach('file', buf, { filename: name, contentType: mimetype });

  // ───────────── access ─────────────

  describe('authorisation', () => {
    it('rejects anonymous and customer access to every admin route', async () => {
      const c = await registerCustomer(ctx, 'c@example.com');
      const routes: [string, string][] = [
        ['get', '/api/v1/admin/homepage'],
        ['get', '/api/v1/admin/homepage/preview'],
        ['patch', '/api/v1/admin/homepage'],
        ['post', '/api/v1/admin/homepage/sections'],
        ['patch', '/api/v1/admin/homepage/reorder'],
        ['post', '/api/v1/admin/homepage/publish'],
        ['post', '/api/v1/admin/homepage/rollback'],
        ['post', '/api/v1/admin/homepage/media'],
        ['post', '/api/v1/admin/homepage/media/video-ticket'],
        ['delete', '/api/v1/admin/homepage/media/x'],
      ];
      for (const [m, path] of routes) {
        await (ctx.http() as unknown as Record<string, (p: string) => import('supertest').Test>)[
          m
        ]!(path).expect(401);
        await (ctx.http() as unknown as Record<string, (p: string) => import('supertest').Test>)[
          m
        ]!(path)
          .set(auth(c.token))
          .expect(403);
      }
    });

    it('denies SUPPORT (no homepage permission) everything, deny-by-default', async () => {
      await ctx.http().get('/api/v1/admin/homepage').set(auth(support)).expect(403);
      const s = await state();
      await patch({ baseVersion: s.draftVersion, announcements: [] }, support).expect(403);
      await ctx
        .http()
        .post('/api/v1/admin/homepage/publish')
        .set(auth(support))
        .send({ baseVersion: s.draftVersion })
        .expect(403);
      await ctx
        .http()
        .post('/api/v1/admin/homepage/media')
        .set(auth(support))
        .attach('file', PNG, { filename: 'a.png', contentType: 'image/png' })
        .expect(403);
      await ctx
        .http()
        .post('/api/v1/admin/homepage/media/video-ticket')
        .set(auth(support))
        .expect(403);
    });
  });

  // ───────────── drafts & publishing ─────────────

  describe('draft, publish and rollback', () => {
    it('serves the original design before anything is published, with the real free-shipping amount', async () => {
      const home = await pub();
      expect(home.version).toBeNull();
      expect(home.hero.heading).toBe('Elegance woven in');
      expect(home.hero.headingHighlight).toBe('every detail');
      expect(home.hero.layout).toBe('split-two-images');
      expect(home.announcements[0]!.text).toBe(
        'Complimentary shipping across India on orders above ₹3,000',
      );
      expect(home.hero.highlights).toEqual([
        'Complimentary shipping above ₹3,000',
        'Cash on delivery',
      ]);
    });

    it('hides shipping offers when checkout has no free-shipping rule', async () => {
      await ctx.prisma.shippingMethod.updateMany({ data: { freeAboveAmount: null } });
      const home = await pub();
      expect(home.announcements.map((a) => a.id)).toEqual(['noor']);
      expect(home.hero.highlights).toEqual(['Cash on delivery']);
    });

    it('saves drafts without changing the live homepage, then publishes atomically', async () => {
      const s = await state();
      const hero = { ...s.draft.hero, heading: 'Festive edit', headingHighlight: 'now live' };
      const saved = (await patch({ baseVersion: s.draftVersion, hero }).expect(200))
        .body as HomepageAdminState;
      expect(saved.draft.hero.heading).toBe('Festive edit');
      expect(saved.hasUnpublishedChanges).toBe(true);

      // Draft isolation: public and anonymous preview never see it.
      expect((await pub()).hero.heading).toBe('Elegance woven in');
      await ctx.http().get('/api/v1/admin/homepage/preview').expect(401);
      const preview = (
        await ctx.http().get('/api/v1/admin/homepage/preview').set(auth(manager)).expect(200)
      ).body as PublicHomepage;
      expect(preview.hero.heading).toBe('Festive edit');

      const done = (await publish(200, 'festive')).body as HomepageAdminState;
      expect(done.published?.version).toBe(1);
      expect(done.hasUnpublishedChanges).toBe(false);
      const live = await pub();
      expect(live.version).toBe(1);
      expect(live.hero.heading).toBe('Festive edit');

      const audit = await ctx.prisma.auditLog.findMany({
        where: { entityType: 'Homepage' },
        orderBy: { createdAt: 'asc' },
      });
      expect(audit.map((a) => a.action)).toEqual(['homepage.draft.update', 'homepage.publish']);
    });

    it('rejects a stale draft version instead of overwriting another admin', async () => {
      const s = await state();
      await patch({ baseVersion: s.draftVersion, announcements: [] }).expect(200);
      const res = await patch({ baseVersion: s.draftVersion, announcements: [] }).expect(409);
      expect(res.body.code).toBe('DRAFT_CONFLICT');
      await ctx
        .http()
        .post('/api/v1/admin/homepage/publish')
        .set(auth(manager))
        .send({ baseVersion: s.draftVersion })
        .expect(409);
    });

    it('validates links and text: unsafe URLs are refused, text is stored as plain text', async () => {
      const s = await state();
      for (const href of [
        'javascript:alert(1)',
        '//evil.example',
        'http://insecure.example',
        'data:text/html,x',
      ]) {
        await patch({
          baseVersion: s.draftVersion,
          hero: { ...s.draft.hero, primaryCta: { label: 'Go', href } },
        }).expect(400);
      }
      const res = await patch({
        baseVersion: s.draftVersion,
        hero: { ...s.draft.hero, heading: '<img src=x onerror=alert(1)>' },
      }).expect(200);
      expect((res.body as HomepageAdminState).draft.hero.heading).toBe(
        '<img src=x onerror=alert(1)>',
      );
    });

    it('blocks publishing hardcoded shipping offers and incomplete layouts, keeping the live page', async () => {
      await publish(200);
      let s = await state();
      await patch({
        baseVersion: s.draftVersion,
        announcements: [
          { id: 'ship', text: 'Free shipping on all orders!', href: null, isActive: true },
        ],
        hero: { ...s.draft.hero, layout: 'full-video', heading: 'Should not go live' },
      }).expect(200);
      s = await state();
      expect(s.publishProblems.join(' ')).toMatch(/shipping offers must use/);
      expect(s.publishProblems.join(' ')).toMatch(/Hero media 1: this layout needs a video/);
      const res = await publish(422);
      expect(res.body.code).toBe('PUBLISH_BLOCKED');
      const live = await pub();
      expect(live.version).toBe(1);
      expect(live.hero.heading).toBe('Elegance woven in');
      expect(await ctx.prisma.homepageRevision.count()).toBe(1);
    });

    it('restores an earlier version as a new revision and resets the draft to it', async () => {
      await publish(200); // v1 = original
      const s = await state();
      await patch({
        baseVersion: s.draftVersion,
        hero: { ...s.draft.hero, heading: 'Version two' },
      }).expect(200);
      await publish(200); // v2
      expect((await pub()).hero.heading).toBe('Version two');

      const v1 = (await state()).revisions.find((r) => r.version === 1)!;
      const after = (
        await ctx
          .http()
          .post('/api/v1/admin/homepage/rollback')
          .set(auth(manager))
          .send({ revisionId: v1.id })
          .expect(200)
      ).body as HomepageAdminState;
      expect(after.published?.version).toBe(3);
      expect(after.revisions[0]).toMatchObject({
        version: 3,
        restoredFromVersion: 1,
        isLive: true,
      });
      expect(after.draft.hero.heading).toBe('Elegance woven in');
      expect((await pub()).hero.heading).toBe('Elegance woven in');
      await ctx
        .http()
        .post('/api/v1/admin/homepage/rollback')
        .set(auth(manager))
        .send({ revisionId: 'nope' })
        .expect(404);
    });

    it('discards the draft back to the live homepage', async () => {
      await publish(200);
      const s = await state();
      await patch({
        baseVersion: s.draftVersion,
        hero: { ...s.draft.hero, heading: 'Unwanted' },
      }).expect(200);
      const res = (
        await ctx.http().post('/api/v1/admin/homepage/discard').set(auth(manager)).expect(200)
      ).body as HomepageAdminState;
      expect(res.draft.hero.heading).toBe('Elegance woven in');
      expect(res.hasUnpublishedChanges).toBe(false);
    });
  });

  // ───────────── sections ─────────────

  describe('sections and banners', () => {
    const banner = (title: string) => ({
      title,
      layout: 'full',
      media: { source: 'library' },
      heading: 'Diwali edit',
      description: '',
      cta: { label: 'Shop', href: '/collections/noor' },
    });

    it('creates, duplicates, updates, reorders and deletes banners', async () => {
      const created = (
        await ctx
          .http()
          .post('/api/v1/admin/homepage/sections')
          .set(auth(manager))
          .send({ banner: banner('Diwali') })
          .expect(201)
      ).body;
      const id = created.createdId as string;
      let sections = (created as HomepageAdminState).draft.sections;
      expect(sections.at(-1)).toMatchObject({ id, type: 'banner', enabled: false });

      const dup = (
        await ctx
          .http()
          .post('/api/v1/admin/homepage/sections')
          .set(auth(manager))
          .send({ duplicateOf: id })
          .expect(201)
      ).body;
      sections = (dup as HomepageAdminState).draft.sections;
      const copy = sections.find((s) => s.id === dup.createdId)!;
      expect(copy.type === 'banner' && copy.banner.title).toBe('Diwali (copy)');

      await ctx
        .http()
        .patch(`/api/v1/admin/homepage/sections/${id}`)
        .set(auth(manager))
        .send({ enabled: true })
        .expect(200);
      const ids = sections.map((s) => s.id).reverse();
      const re = (
        await ctx
          .http()
          .patch('/api/v1/admin/homepage/reorder')
          .set(auth(manager))
          .send({ ids })
          .expect(200)
      ).body as HomepageAdminState;
      expect(re.draft.sections.map((s) => s.id)).toEqual(ids);

      await ctx
        .http()
        .patch('/api/v1/admin/homepage/reorder')
        .set(auth(manager))
        .send({ ids: ids.slice(1) })
        .expect(422);
      await ctx
        .http()
        .patch('/api/v1/admin/homepage/reorder')
        .set(auth(manager))
        .send({ ids: [...ids.slice(1), ids[1]] })
        .expect(422);

      await ctx
        .http()
        .delete(`/api/v1/admin/homepage/sections/${dup.createdId}`)
        .set(auth(manager))
        .expect(200);
      await ctx
        .http()
        .delete('/api/v1/admin/homepage/sections/hero')
        .set(auth(manager))
        .expect(422);
      await ctx
        .http()
        .delete('/api/v1/admin/homepage/sections/missing')
        .set(auth(manager))
        .expect(404);
      expect((await state()).draft.sections.filter((s) => s.type === 'banner')).toHaveLength(1);
    });

    it('publishes section order and visibility; disabled sections never reach customers', async () => {
      const s = await state();
      const sections = s.draft.sections.map((x) =>
        x.type === 'testimonials' ? { ...x, enabled: false } : x,
      );
      sections.unshift(
        sections.splice(
          sections.findIndex((x) => x.type === 'brand-story'),
          1,
        )[0]!,
      );
      await patch({ baseVersion: s.draftVersion, sections }).expect(200);
      await publish(200);
      const live = await pub();
      expect(live.sections[0]!.type).toBe('brand-story');
      expect(live.sections.some((x) => x.type === 'testimonials')).toBe(false);
    });

    it('requires every built-in section exactly once', async () => {
      const s = await state();
      await patch({
        baseVersion: s.draftVersion,
        sections: s.draft.sections.filter((x) => x.type !== 'hero'),
      }).expect(400);
    });

    it('refuses to publish an active banner without media', async () => {
      await ctx
        .http()
        .post('/api/v1/admin/homepage/sections')
        .set(auth(manager))
        .send({ banner: banner('Empty'), enabled: true })
        .expect(201);
      expect((await publish(422)).body.message).toMatch(/Banner "Empty": choose an image or video/);
    });
  });

  // ───────────── media ─────────────

  describe('image uploads', () => {
    it('accepts JPEG, PNG and AVIF by their real signature', async () => {
      const png = (await upload(PNG, 'image/png').expect(201)).body;
      expect(png).toMatchObject({
        kind: 'IMAGE',
        status: 'READY',
        width: 1200,
        usage: { published: false, draft: false },
      });
      await upload(JPEG, 'image/jpeg', 'a.jpg').expect(201);
      await upload(AVIF, 'image/avif', 'a.avif').expect(201);
      const audit = await ctx.prisma.auditLog.count({ where: { action: 'homepage.media.upload' } });
      expect(audit).toBe(3);
    });

    it('rejects missing, mislabelled, non-image and oversized files', async () => {
      await ctx.http().post('/api/v1/admin/homepage/media').set(auth(manager)).expect(400);
      await upload(
        Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'),
        'image/png',
        'x.png',
      ).expect(415);
      await upload(JPEG, 'image/png', 'x.png').expect(415); // label and content disagree
      await upload(PNG, 'text/html', 'x.html').expect(415);
      const big = Buffer.concat([PNG, Buffer.alloc(10 * 1024 * 1024)]);
      await upload(big, 'image/png').expect(413);
      expect(await ctx.prisma.homepageMedia.count()).toBe(0);
    });

    it('reports a clear error when media storage is not configured', async () => {
      storage.configured = false;
      expect((await upload(PNG, 'image/png').expect(503)).body.code).toBe(
        'CLOUDINARY_NOT_CONFIGURED',
      );
    });
  });

  describe('video uploads', () => {
    const finalize = (publicId: string) =>
      ctx
        .http()
        .post('/api/v1/admin/homepage/media/video')
        .set(auth(manager))
        .send({ publicId, fileName: 'loop.mp4' });

    it('issues a signed ticket without exposing credentials', async () => {
      const res = await ctx
        .http()
        .post('/api/v1/admin/homepage/media/video-ticket')
        .set(auth(manager))
        .expect(200);
      expect(res.body.fields.signature).toBeDefined();
      expect(JSON.stringify(res.body)).not.toMatch(/api_secret/);
    });

    it('verifies the stored file on the media host and deletes unacceptable uploads', async () => {
      const id = (n: string) => `${videoFolder()}/${n.repeat(24)}`;
      storage.videos.set(id('a'), video(id('a'), { format: 'avi' }));
      storage.videos.set(id('b'), video(id('b'), { bytes: 60 * 1024 * 1024 }));
      storage.videos.set(id('c'), video(id('c'), { durationSec: 95 }));
      await finalize(id('a')).expect(415);
      await finalize(id('b')).expect(413);
      expect((await finalize(id('c')).expect(422)).body.code).toBe('VIDEO_TOO_LONG');
      expect(storage.discarded).toEqual([id('a'), id('b'), id('c')]);
      await finalize(id('d')).expect(404); // never uploaded
      await finalize('aureva-atelier/products/noor/originals/ombre-pink').expect(422); // not ours
      expect(await ctx.prisma.homepageMedia.count()).toBe(0);
    });

    it('tracks processing until the optimised renditions exist, and blocks publishing until ready', async () => {
      const pid = `${videoFolder()}/${'e'.repeat(24)}`;
      storage.videos.set(pid, video(pid));
      const item = (await finalize(pid).expect(201)).body;
      expect(item).toMatchObject({ kind: 'VIDEO', status: 'PROCESSING', durationSec: 12 });

      const s = await state();
      const slots = [...s.draft.hero.slots];
      slots[0] = { ...slots[0]!, source: 'library', mediaId: item.id };
      await patch({
        baseVersion: s.draftVersion,
        hero: { ...s.draft.hero, layout: 'split-one-video', slots },
      }).expect(200);
      expect((await state()).publishProblems.join(' ')).toMatch(/still processing/);

      storage.videos.set(pid, video(pid, { renditionsReady: true }));
      const ready = (
        await ctx
          .http()
          .post(`/api/v1/admin/homepage/media/${item.id}/refresh`)
          .set(auth(manager))
          .expect(200)
      ).body;
      expect(ready.status).toBe('READY');
      await publish(200);
      const live = await pub();
      const slot = live.hero.slots[0]!;
      expect(slot.kind).toBe('video');
      // Customers get width-limited, silent H.264 renditions and a poster - never the original.
      expect(slot.desktop!.video!.desktopSrc).toContain(
        '/upload/ac_none,br_2m,c_limit,h_1280,q_auto,vc_h264,w_1280/',
      );
      expect(slot.desktop!.video!.mobileSrc).toContain(
        '/upload/ac_none,br_1m,c_limit,h_960,q_auto,vc_h264,w_960/',
      );
      expect(slot.desktop!.video!.poster.src).toMatch(/\.jpg$/);
    });
  });

  describe('media library references', () => {
    it('refuses to delete media used by the live homepage or the draft; unused media is removed', async () => {
      const a = (await upload(PNG, 'image/png', 'live.png').expect(201)).body;
      const b = (await upload(PNG, 'image/png', 'draft.png').expect(201)).body;
      const c = (await upload(PNG, 'image/png', 'spare.png').expect(201)).body;

      let s = await state();
      let slots = [...s.draft.hero.slots];
      slots[0] = { ...slots[0]!, source: 'library', mediaId: a.id };
      await patch({ baseVersion: s.draftVersion, hero: { ...s.draft.hero, slots } }).expect(200);
      await publish(200);
      s = await state();
      slots = [...s.draft.hero.slots];
      slots[0] = { ...slots[0]!, mediaId: b.id };
      await patch({ baseVersion: s.draftVersion, hero: { ...s.draft.hero, slots } }).expect(200);

      const list = (
        await ctx.http().get('/api/v1/admin/homepage/media').set(auth(manager)).expect(200)
      ).body.items;
      const usage = Object.fromEntries(
        list.map((m: { fileName: string; usage: object }) => [m.fileName, m.usage]),
      );
      expect(usage).toEqual({
        'live.png': { published: true, draft: false },
        'draft.png': { published: false, draft: true },
        'spare.png': { published: false, draft: false },
      });

      expect(
        (
          await ctx
            .http()
            .delete(`/api/v1/admin/homepage/media/${a.id}`)
            .set(auth(manager))
            .expect(409)
        ).body.code,
      ).toBe('MEDIA_IN_USE');
      await ctx
        .http()
        .delete(`/api/v1/admin/homepage/media/${b.id}`)
        .set(auth(manager))
        .expect(409);
      await ctx
        .http()
        .delete(`/api/v1/admin/homepage/media/${c.id}`)
        .set(auth(manager))
        .expect(200);
      const after = (
        await ctx.http().get('/api/v1/admin/homepage/media').set(auth(manager)).expect(200)
      ).body.items;
      expect(after.map((m: { fileName: string }) => m.fileName).sort()).toEqual([
        'draft.png',
        'live.png',
      ]);
      // Soft delete: the row (and the file on the media host) remain for older revisions.
      expect(await ctx.prisma.homepageMedia.count()).toBe(3);
    });

    it('filters the library by type, usage and search text', async () => {
      await upload(PNG, 'image/png', 'saree-blush.png').expect(201);
      await upload(PNG, 'image/png', 'kurti-green.png').expect(201);
      const q = (qs: string) =>
        ctx.http().get(`/api/v1/admin/homepage/media?${qs}`).set(auth(manager)).expect(200);
      expect((await q('q=blush')).body.items).toHaveLength(1);
      expect((await q('kind=VIDEO')).body.items).toHaveLength(0);
      expect((await q('usage=unused')).body.items).toHaveLength(2);
    });
  });

  it('the shared default document is a valid homepage', () => {
    expect(defaultHomepageContent('noor').hero.primaryCta?.href).toBe('/collections/noor');
  });
});
