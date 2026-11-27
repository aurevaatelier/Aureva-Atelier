import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { HomepageMedia } from '@prisma/client';
import {
  FIXED_SECTION_TYPES,
  FREE_SHIPPING_TOKEN,
  HERO_LAYOUT_SLOTS,
  HOMEPAGE_VIDEO_MAX_BYTES,
  HOMEPAGE_VIDEO_MAX_SECONDS,
  SECTION_LABELS,
  defaultHomepageContent,
  homepageContentSchema,
  type HomepageAdminState,
  type HomepageBanner,
  type HomepageContent,
  type HomepageDraftPatch,
  type HomepageMediaItem,
  type HomepageSection,
  type MediaSlot,
  type PublicHomepage,
  type ResolvedAsset,
  type ResolvedSlot,
} from '@aureva/shared';
import { randomBytes } from 'node:crypto';
import { BusinessError } from '../common/errors';
import { PrismaService } from '../prisma/prisma.service';
import {
  HOMEPAGE_MEDIA_STORAGE,
  VIDEO_FORMATS,
  isOwnVideoId,
  thumbnailFor,
  videoDelivery,
  type HomepageMediaStorage,
} from './homepage-media.storage';

const CONFIG_ID = 'default';
type Tx = Prisma.TransactionClient;

export interface Actor {
  id: string;
  name: string | null;
}

/** Every HomepageMedia id a document points at (hero slots - used or not - and banners). */
export function referencedMediaIds(content: HomepageContent): Set<string> {
  const ids = new Set<string>();
  const add = (s: MediaSlot) => {
    for (const id of [s.mediaId, s.mobileMediaId, s.posterMediaId]) if (id) ids.add(id);
  };
  content.hero.slots.forEach(add);
  for (const s of content.sections) if (s.type === 'banner') add(s.banner.media);
  return ids;
}

const SHIPPING_CLAIM =
  /(free|complimentary)\s+(shipping|delivery)|(shipping|delivery)\s+(is\s+)?(free|complimentary)/i;

const formatRupees = (paise: number) =>
  `₹${(paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

const newId = (prefix: string) => `${prefix}-${randomBytes(4).toString('hex')}`;

const parseContent = (raw: unknown): HomepageContent => homepageContentSchema.parse(raw);

@Injectable()
export class HomepageService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(HOMEPAGE_MEDIA_STORAGE) private readonly storage: HomepageMediaStorage,
  ) {}

  // ───────────── configuration row ─────────────

  /** The singleton row, created from the built-in defaults if a fresh database has none. */
  private async ensureConfig(tx: Tx = this.prisma) {
    const existing = await tx.homepageConfiguration.findUnique({ where: { id: CONFIG_ID } });
    if (existing) return existing;
    const featured = await tx.collection.findFirst({
      where: { isFeatured: true, isActive: true },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      select: { slug: true },
    });
    const content = defaultHomepageContent(featured?.slug ?? null);
    return tx.homepageConfiguration.upsert({
      where: { id: CONFIG_ID },
      create: { id: CONFIG_ID, draft: content as Prisma.InputJsonValue },
      update: {},
    });
  }

  /** Locks the configuration row for the rest of the transaction (serialises all writers). */
  private async lockConfig(tx: Tx) {
    await this.ensureConfig(tx);
    await tx.$queryRaw`SELECT "id" FROM "homepage_configuration" WHERE "id" = ${CONFIG_ID} FOR UPDATE`;
    return tx.homepageConfiguration.findUniqueOrThrow({
      where: { id: CONFIG_ID },
      include: { publishedRevision: true },
    });
  }

  private async writeDraft(tx: Tx, content: HomepageContent, actor: Actor) {
    // Each part was validated on the way in; this checks the document as a whole (e.g. every
    // built-in section present exactly once) and answers 400, never 500.
    const parsed = homepageContentSchema.safeParse(content);
    if (!parsed.success) {
      throw new BadRequestException(
        parsed.error.issues.map((i) => `${i.path.join('.') || 'content'}: ${i.message}`),
      );
    }
    const valid = parsed.data;
    await tx.homepageConfiguration.update({
      where: { id: CONFIG_ID },
      data: {
        draft: valid as Prisma.InputJsonValue,
        draftVersion: { increment: 1 },
        draftUpdatedAt: new Date(),
        draftUpdatedById: actor.id,
      },
    });
  }

  /** Read-modify-write of the draft under a row lock; `mutate` returns the new document. */
  private async mutateDraft(
    actor: Actor,
    mutate: (draft: HomepageContent) => HomepageContent,
    baseVersion?: number,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const cfg = await this.lockConfig(tx);
      if (baseVersion !== undefined && baseVersion !== cfg.draftVersion) {
        throw new BusinessError(
          'DRAFT_CONFLICT',
          'The draft was changed in another session. Reload to see the latest version.',
          { draftVersion: cfg.draftVersion },
          409,
        );
      }
      await this.writeDraft(tx, mutate(parseContent(cfg.draft)), actor);
    });
  }

  // ───────────── reads ─────────────

  async adminState(): Promise<HomepageAdminState> {
    const cfg = await this.ensureConfig();
    const full = await this.prisma.homepageConfiguration.findUniqueOrThrow({
      where: { id: CONFIG_ID },
      include: { publishedRevision: true },
    });
    const draft = parseContent(cfg.draft);
    const [revisions, threshold, collections, products] = await Promise.all([
      this.prisma.homepageRevision.findMany({ orderBy: { version: 'desc' }, take: 20 }),
      this.freeShippingThreshold(),
      this.prisma.collection.findMany({
        orderBy: { sortOrder: 'asc' },
        select: { slug: true, name: true, isFeatured: true, isActive: true },
      }),
      this.prisma.product.findMany({
        where: { status: 'ACTIVE' },
        orderBy: { name: 'asc' },
        select: { slug: true, name: true },
      }),
    ]);
    const published = full.publishedRevision;
    return {
      draft,
      draftVersion: cfg.draftVersion,
      draftUpdatedAt: cfg.draftUpdatedAt.toISOString(),
      hasUnpublishedChanges:
        !published || JSON.stringify(parseContent(published.content)) !== JSON.stringify(draft),
      published: published
        ? { version: published.version, publishedAt: published.createdAt.toISOString() }
        : null,
      revisions: revisions.map((r) => ({
        id: r.id,
        version: r.version,
        note: r.note,
        publishedAt: r.createdAt.toISOString(),
        publishedBy: r.publishedByName,
        restoredFromVersion: r.restoredFromVersion,
        isLive: r.id === full.publishedRevisionId,
      })),
      publishProblems: await this.problems(draft, threshold),
      freeShippingThreshold: threshold === null ? null : formatRupees(threshold),
      options: { collections, products },
      cloudinaryConfigured: this.storage.isConfigured(),
    };
  }

  /** What customers see. Only published content; built-in defaults before anything is published. */
  async publicHomepage(): Promise<PublicHomepage> {
    const cfg = await this.prisma.homepageConfiguration.findUnique({
      where: { id: CONFIG_ID },
      include: { publishedRevision: true },
    });
    const rev = cfg?.publishedRevision;
    const content = rev ? parseContent(rev.content) : defaultHomepageContent(null);
    return this.resolve(content, rev ? { version: rev.version, at: rev.createdAt } : null);
  }

  /** The draft, resolved exactly like the public homepage (admin preview). */
  async previewHomepage(): Promise<PublicHomepage> {
    const cfg = await this.ensureConfig();
    return this.resolve(parseContent(cfg.draft), null);
  }

  // ───────────── draft edits ─────────────

  async patchDraft(patch: HomepageDraftPatch, actor: Actor) {
    const { baseVersion, ...changes } = patch;
    await this.mutateDraft(actor, (d) => ({ ...d, ...changes }), baseVersion);
  }

  async createSection(
    input: { duplicateOf: string } | { banner: HomepageBanner; enabled: boolean },
    actor: Actor,
  ): Promise<string> {
    const id = newId('banner');
    await this.mutateDraft(actor, (d) => {
      let section: HomepageSection;
      let at = d.sections.length;
      if ('duplicateOf' in input) {
        const idx = d.sections.findIndex((s) => s.id === input.duplicateOf);
        const src = d.sections[idx];
        if (!src) throw new NotFoundException('Section not found');
        if (src.type !== 'banner')
          throw new BusinessError(
            'SECTION_FIXED',
            'Only banners can be duplicated.',
            undefined,
            422,
          );
        section = {
          ...src,
          id,
          enabled: false,
          banner: { ...src.banner, title: `${src.banner.title} (copy)`.slice(0, 80) },
        };
        at = idx + 1;
      } else {
        section = { id, type: 'banner', enabled: input.enabled, banner: input.banner };
      }
      if (d.sections.filter((s) => s.type === 'banner').length >= 12)
        throw new BusinessError(
          'BANNER_LIMIT',
          'A homepage can have at most 12 banners.',
          undefined,
          422,
        );
      const sections = [...d.sections];
      sections.splice(at, 0, section);
      return { ...d, sections };
    });
    return id;
  }

  async updateSection(
    id: string,
    patch: { enabled?: boolean; banner?: HomepageBanner },
    actor: Actor,
  ) {
    await this.mutateDraft(actor, (d) => {
      const s = d.sections.find((x) => x.id === id);
      if (!s) throw new NotFoundException('Section not found');
      if (patch.banner && s.type !== 'banner')
        throw new BusinessError(
          'SECTION_FIXED',
          'This section has no banner content.',
          undefined,
          422,
        );
      return {
        ...d,
        sections: d.sections.map((x) =>
          x.id !== id
            ? x
            : x.type === 'banner'
              ? {
                  ...x,
                  ...(patch.enabled !== undefined && { enabled: patch.enabled }),
                  ...(patch.banner && { banner: patch.banner }),
                }
              : { ...x, ...(patch.enabled !== undefined && { enabled: patch.enabled }) },
        ),
      };
    });
  }

  async deleteSection(id: string, actor: Actor) {
    await this.mutateDraft(actor, (d) => {
      const s = d.sections.find((x) => x.id === id);
      if (!s) throw new NotFoundException('Section not found');
      if (s.type !== 'banner')
        throw new BusinessError(
          'SECTION_FIXED',
          'Built-in sections cannot be deleted. Hide them instead.',
          undefined,
          422,
        );
      return { ...d, sections: d.sections.filter((x) => x.id !== id) };
    });
  }

  async reorder(ids: string[], actor: Actor) {
    await this.mutateDraft(actor, (d) => {
      const current = d.sections.map((s) => s.id);
      if (
        ids.length !== current.length ||
        new Set(ids).size !== ids.length ||
        !ids.every((i) => current.includes(i))
      )
        throw new BusinessError(
          'REORDER_MISMATCH',
          'The order must list every section exactly once. Reload and try again.',
          undefined,
          422,
        );
      const byId = new Map(d.sections.map((s) => [s.id, s]));
      return { ...d, sections: ids.map((i) => byId.get(i)!) };
    });
  }

  // ───────────── publishing ─────────────

  /**
   * Snapshots the draft as a new immutable revision and makes it live, in one transaction under
   * the configuration row lock. Any failure rolls the whole thing back: the previous revision
   * stays live.
   */
  async publish(baseVersion: number, note: string | undefined, actor: Actor) {
    return this.prisma.$transaction(async (tx) => {
      const cfg = await this.lockConfig(tx);
      if (cfg.draftVersion !== baseVersion) {
        throw new BusinessError(
          'DRAFT_CONFLICT',
          'The draft changed since you last loaded it. Review the latest version before publishing.',
          { draftVersion: cfg.draftVersion },
          409,
        );
      }
      const draft = parseContent(cfg.draft);
      const problems = await this.problems(draft, await this.freeShippingThreshold(tx), tx);
      if (problems.length) {
        throw new BusinessError(
          'PUBLISH_BLOCKED',
          `Cannot publish yet: ${problems.join(' ')}`,
          { problems },
          422,
        );
      }
      const rev = await this.createRevision(tx, draft, actor, note ?? null, null);
      return { version: rev.version };
    });
  }

  /** Restores an earlier revision by publishing a copy of it (history is never rewritten). */
  async rollback(revisionId: string, actor: Actor) {
    return this.prisma.$transaction(async (tx) => {
      await this.lockConfig(tx);
      const target = await tx.homepageRevision.findUnique({ where: { id: revisionId } });
      if (!target) throw new NotFoundException('Revision not found');
      const content = parseContent(target.content);
      const problems = await this.problems(content, await this.freeShippingThreshold(tx), tx);
      if (problems.length) {
        throw new BusinessError(
          'RESTORE_BLOCKED',
          `This version can no longer be published: ${problems.join(' ')}`,
          { problems },
          422,
        );
      }
      const rev = await this.createRevision(
        tx,
        content,
        actor,
        `Restored version ${target.version}`,
        target.version,
      );
      // The draft follows the restored homepage so the next edit starts from what is live.
      await this.writeDraft(tx, content, actor);
      return { version: rev.version };
    });
  }

  async discardDraft(actor: Actor) {
    await this.prisma.$transaction(async (tx) => {
      const cfg = await this.lockConfig(tx);
      const live = cfg.publishedRevision
        ? parseContent(cfg.publishedRevision.content)
        : defaultHomepageContent(null);
      await this.writeDraft(tx, live, actor);
    });
  }

  private async createRevision(
    tx: Tx,
    content: HomepageContent,
    actor: Actor,
    note: string | null,
    restoredFromVersion: number | null,
  ) {
    const last = await tx.homepageRevision.aggregate({ _max: { version: true } });
    const rev = await tx.homepageRevision.create({
      data: {
        version: (last._max.version ?? 0) + 1,
        content: content as Prisma.InputJsonValue,
        note,
        publishedById: actor.id,
        publishedByName: actor.name,
        restoredFromVersion,
      },
    });
    await tx.homepageConfiguration.update({
      where: { id: CONFIG_ID },
      data: { publishedRevisionId: rev.id },
    });
    return rev;
  }

  // ───────────── validation ─────────────

  async freeShippingThreshold(tx: Tx = this.prisma): Promise<number | null> {
    const methods = await tx.shippingMethod.findMany({
      where: { isActive: true },
      select: { fee: true, freeAboveAmount: true },
    });
    if (!methods.length) return null;
    // An offer is only true if EVERY active method ships free at that amount.
    let threshold = 0;
    for (const m of methods) {
      const t = m.freeAboveAmount ?? (m.fee === 0 ? 0 : null);
      if (t === null) return null;
      threshold = Math.max(threshold, t);
    }
    return threshold > 0 ? threshold : null;
  }

  /** Human-readable reasons the document cannot go live. Empty = publishable. */
  async problems(
    content: HomepageContent,
    threshold: number | null,
    tx: Tx = this.prisma,
  ): Promise<string[]> {
    const out: string[] = [];
    const ids = [...referencedMediaIds(content)];
    const media = new Map(
      (await tx.homepageMedia.findMany({ where: { id: { in: ids } } })).map((m) => [m.id, m]),
    );
    const checkSlot = (
      slot: MediaSlot,
      need: 'image' | 'video' | 'any',
      where: string,
      catalogAllowed: boolean,
    ) => {
      if (slot.source === 'catalog') {
        if (!catalogAllowed) out.push(`${where}: choose media from the library.`);
        else if (need === 'video') out.push(`${where}: this layout needs a video here.`);
        // An unpublished product is not an error: the storefront falls back to the newest one.
        return;
      }
      const m = slot.mediaId ? media.get(slot.mediaId) : undefined;
      if (!m) return void out.push(`${where}: choose an image or video.`);
      if (m.deletedAt) out.push(`${where}: "${m.fileName}" was removed from the media library.`);
      const kind = m.kind === 'VIDEO' ? 'video' : 'image';
      if (need !== 'any' && kind !== need)
        out.push(`${where}: this layout needs ${need === 'video' ? 'a video' : 'an image'} here.`);
      if (m.kind === 'VIDEO' && m.status !== 'READY')
        out.push(
          `${where}: video "${m.fileName}" is ${m.status === 'FAILED' ? 'not playable' : 'still processing'}.`,
        );
      const mobile = slot.mobileMediaId ? media.get(slot.mobileMediaId) : undefined;
      if (slot.mobileMediaId && (!mobile || mobile.deletedAt))
        out.push(`${where}: the mobile media is missing.`);
      if (mobile?.kind === 'VIDEO' && mobile.status !== 'READY')
        out.push(`${where}: mobile video "${mobile.fileName}" is still processing.`);
      if (slot.posterMediaId) {
        const p = media.get(slot.posterMediaId);
        if (!p || p.deletedAt || p.kind !== 'IMAGE')
          out.push(`${where}: the poster must be an image.`);
      }
    };

    const need = HERO_LAYOUT_SLOTS[content.hero.layout];
    need.forEach((n, i) => checkSlot(content.hero.slots[i]!, n, `Hero media ${i + 1}`, true));

    for (const s of content.sections) {
      if (s.type === 'banner' && s.enabled)
        checkSlot(s.banner.media, 'any', `Banner "${s.banner.title}"`, false);
    }

    const claims = [
      ...content.announcements
        .filter((a) => a.isActive)
        .map((a) => ({ text: a.text, where: 'Announcement' })),
      ...content.hero.highlights.map((h) => ({ text: h.text, where: 'Hero highlight' })),
    ];
    for (const c of claims) {
      if (SHIPPING_CLAIM.test(c.text) && !c.text.includes(FREE_SHIPPING_TOKEN))
        out.push(
          `${c.where} "${c.text}": shipping offers must use ${FREE_SHIPPING_TOKEN} so the amount always matches checkout.`,
        );
    }
    // Lines using the token while no free-shipping rule exists are hidden, not blocked.
    void threshold;

    // A chosen collection that is missing or inactive is not blocking: like before the CMS, the
    // storefront simply hides that section.
    for (const t of FIXED_SECTION_TYPES) {
      if (!content.sections.some((s) => s.type === t))
        out.push(`Section "${SECTION_LABELS[t]}" is missing.`);
    }
    return out;
  }

  // ───────────── resolution ─────────────

  private async resolve(
    content: HomepageContent,
    published: { version: number; at: Date } | null,
  ): Promise<PublicHomepage> {
    const ids = [...referencedMediaIds(content)];
    const [rows, threshold] = await Promise.all([
      this.prisma.homepageMedia.findMany({ where: { id: { in: ids } } }),
      this.freeShippingThreshold(),
    ]);
    const media = new Map(rows.map((m) => [m.id, m]));
    const fill = (text: string): string | null =>
      text.includes(FREE_SHIPPING_TOKEN)
        ? threshold === null
          ? null
          : text.split(FREE_SHIPPING_TOKEN).join(formatRupees(threshold))
        : text;

    const { slots, highlights, ...heroText } = content.hero;
    const used = HERO_LAYOUT_SLOTS[content.hero.layout].length;
    return {
      version: published?.version ?? null,
      publishedAt: published?.at.toISOString() ?? null,
      hero: {
        ...heroText,
        slots: slots.slice(0, used).map((s) => this.resolveSlot(s, media)),
        highlights: highlights.map((h) => fill(h.text)).filter((t): t is string => !!t),
      },
      announcements: content.announcements
        .filter((a) => a.isActive)
        .map((a) => ({ id: a.id, text: fill(a.text), href: a.href }))
        .filter((a): a is { id: string; text: string; href: string | null } => !!a.text),
      sections: content.sections
        .filter((s) => s.enabled)
        .map((s) =>
          s.type === 'banner'
            ? {
                id: s.id,
                type: 'banner' as const,
                banner: {
                  ...s.banner,
                  id: s.id,
                  media:
                    s.banner.media.source === 'library'
                      ? this.resolveSlot(s.banner.media, media)
                      : null,
                },
              }
            : { id: s.id, type: s.type },
        ),
      collections: content.collections,
    };
  }

  private resolveSlot(slot: MediaSlot, media: Map<string, HomepageMedia>): ResolvedSlot {
    const base = {
      focalX: slot.focalX,
      focalY: slot.focalY,
      fit: slot.fit,
      href: slot.href,
      autoplay: slot.autoplay,
      loop: slot.loop,
    };
    if (slot.source === 'catalog') {
      return {
        ...base,
        kind: 'image',
        catalogProductSlug: slot.productSlug,
        desktop: null,
        mobile: null,
        alt: slot.alt,
      };
    }
    const desktopRow = slot.mediaId ? media.get(slot.mediaId) : undefined;
    const poster = slot.posterMediaId ? media.get(slot.posterMediaId) : undefined;
    const asset = (m: HomepageMedia | undefined): ResolvedAsset | null => {
      if (!m) return null;
      if (m.kind === 'VIDEO' && m.status !== 'READY') return null;
      const width = m.width ?? 1600;
      const height = m.height ?? 900;
      if (m.kind === 'IMAGE') return { kind: 'image', src: m.url, width, height };
      const d = videoDelivery(m.url);
      return {
        kind: 'video',
        src: d.posterSrc,
        width,
        height,
        video: {
          desktopSrc: d.desktopSrc,
          mobileSrc: d.mobileSrc,
          poster:
            poster && poster.kind === 'IMAGE'
              ? { src: poster.url, width: poster.width ?? width, height: poster.height ?? height }
              : { src: d.posterSrc, width, height },
        },
      };
    };
    const desktop = asset(desktopRow);
    return {
      ...base,
      kind: desktop?.kind ?? 'image',
      desktop,
      mobile: asset(slot.mobileMediaId ? media.get(slot.mobileMediaId) : undefined),
      alt: slot.alt || desktopRow?.altText || '',
    };
  }

  // ───────────── media library ─────────────

  private async usage(): Promise<{ published: Set<string>; draft: Set<string> }> {
    const cfg = await this.ensureConfig();
    const full = await this.prisma.homepageConfiguration.findUniqueOrThrow({
      where: { id: CONFIG_ID },
      include: { publishedRevision: true },
    });
    return {
      draft: referencedMediaIds(parseContent(cfg.draft)),
      published: full.publishedRevision
        ? referencedMediaIds(parseContent(full.publishedRevision.content))
        : new Set(),
    };
  }

  toItem(m: HomepageMedia, u: { published: Set<string>; draft: Set<string> }): HomepageMediaItem {
    return {
      id: m.id,
      kind: m.kind,
      status: m.status,
      publicId: m.publicId,
      url: m.url,
      thumbnailUrl: thumbnailFor(m.kind, m.url),
      fileName: m.fileName,
      format: m.format,
      bytes: m.bytes,
      width: m.width,
      height: m.height,
      durationSec: m.durationSec,
      altText: m.altText,
      createdAt: m.createdAt.toISOString(),
      usage: { published: u.published.has(m.id), draft: u.draft.has(m.id) },
    };
  }

  async listMedia(q: { q?: string; kind?: 'IMAGE' | 'VIDEO'; usage?: 'used' | 'unused' }) {
    const [rows, u] = await Promise.all([
      this.prisma.homepageMedia.findMany({
        where: {
          deletedAt: null,
          ...(q.kind && { kind: q.kind }),
          ...(q.q && {
            OR: [
              { fileName: { contains: q.q, mode: 'insensitive' } },
              { altText: { contains: q.q, mode: 'insensitive' } },
            ],
          }),
        },
        orderBy: { createdAt: 'desc' },
        take: 200,
      }),
      this.usage(),
    ]);
    const items = rows.map((m) => this.toItem(m, u));
    const used = (i: HomepageMediaItem) => i.usage.published || i.usage.draft;
    return {
      items: q.usage ? items.filter((i) => (q.usage === 'used' ? used(i) : !used(i))) : items,
    };
  }

  async mediaItem(id: string) {
    const m = await this.prisma.homepageMedia.findUnique({ where: { id } });
    if (!m || m.deletedAt) throw new NotFoundException('Media not found');
    return this.toItem(m, await this.usage());
  }

  async createImage(
    meta: {
      publicId: string;
      url: string;
      format: string;
      bytes: number;
      width: number;
      height: number;
    },
    fileName: string,
    altText: string,
    actor: Actor,
  ) {
    const m = await this.prisma.homepageMedia.create({
      data: { kind: 'IMAGE', status: 'READY', ...meta, fileName, altText, uploadedById: actor.id },
    });
    return this.toItem(m, await this.usage());
  }

  /**
   * A browser finished a signed direct upload. Trust nothing it says: look the asset up on the
   * media host and check type, size and duration there. Anything unacceptable is deleted.
   */
  async finalizeVideo(publicId: string, fileName: string, altText: string, actor: Actor) {
    if (!isOwnVideoId(publicId))
      throw new BusinessError('UPLOAD_NOT_FOUND', 'Unexpected upload id.', undefined, 422);
    const dupe = await this.prisma.homepageMedia.findUnique({ where: { publicId } });
    if (dupe) return this.toItem(dupe, await this.usage());
    const v = await this.storage.inspectVideo(publicId);
    if (!v)
      throw new BusinessError(
        'UPLOAD_NOT_FOUND',
        'The upload was not found. Try uploading again.',
        undefined,
        404,
      );
    const reject = async (code: string, message: string, status = 422) => {
      await this.storage.discard(publicId, 'video');
      throw new BusinessError(code, message, undefined, status);
    };
    if (!(VIDEO_FORMATS as readonly string[]).includes(v.format.toLowerCase()))
      await reject('MEDIA_INVALID', 'Upload an MP4, WebM or MOV video.', 415);
    if (v.bytes > HOMEPAGE_VIDEO_MAX_BYTES)
      await reject('MEDIA_TOO_LARGE', 'Videos must be 50 MB or smaller.', 413);
    if (v.durationSec > HOMEPAGE_VIDEO_MAX_SECONDS)
      await reject(
        'VIDEO_TOO_LONG',
        `Homepage videos must be ${HOMEPAGE_VIDEO_MAX_SECONDS} seconds or shorter.`,
      );
    const m = await this.prisma.homepageMedia.create({
      data: {
        kind: 'VIDEO',
        status: v.renditionsReady ? 'READY' : v.renditionsFailed ? 'FAILED' : 'PROCESSING',
        publicId: v.publicId,
        url: v.url,
        format: v.format,
        bytes: v.bytes,
        width: v.width,
        height: v.height,
        durationSec: v.durationSec,
        fileName,
        altText,
        uploadedById: actor.id,
      },
    });
    return this.toItem(m, await this.usage());
  }

  /** Re-checks a processing video on the media host. */
  async refreshMedia(id: string) {
    const m = await this.prisma.homepageMedia.findUnique({ where: { id } });
    if (!m || m.deletedAt) throw new NotFoundException('Media not found');
    if (m.kind === 'VIDEO' && m.status === 'PROCESSING') {
      const v = await this.storage.inspectVideo(m.publicId);
      const status =
        !v || v.renditionsFailed ? 'FAILED' : v.renditionsReady ? 'READY' : 'PROCESSING';
      if (status !== m.status) {
        const updated = await this.prisma.homepageMedia.update({ where: { id }, data: { status } });
        return this.toItem(updated, await this.usage());
      }
    }
    return this.toItem(m, await this.usage());
  }

  async updateMedia(id: string, altText: string) {
    await this.mediaItem(id);
    const m = await this.prisma.homepageMedia.update({ where: { id }, data: { altText } });
    return this.toItem(m, await this.usage());
  }

  /**
   * Removes an item from the library. Refused while the published homepage or the draft uses it.
   * The row is soft-deleted and the file stays on the media host, so older revisions remain
   * restorable. Product photographs are never stored here, so they can never be affected.
   */
  async deleteMedia(id: string) {
    // Under the configuration lock, so a concurrent draft save cannot start using it meanwhile.
    return this.prisma.$transaction(async (tx) => {
      const cfg = await this.lockConfig(tx);
      const m = await tx.homepageMedia.findUnique({ where: { id } });
      if (!m || m.deletedAt) throw new NotFoundException('Media not found');
      const inDraft = referencedMediaIds(parseContent(cfg.draft)).has(id);
      const live =
        !!cfg.publishedRevision &&
        referencedMediaIds(parseContent(cfg.publishedRevision.content)).has(id);
      if (live || inDraft) {
        throw new BusinessError(
          'MEDIA_IN_USE',
          live
            ? 'This media is on the live homepage. Replace it and publish before deleting it.'
            : 'This media is used in the draft. Remove it from the draft first.',
          { published: live, draft: inDraft },
          409,
        );
      }
      await tx.homepageMedia.update({ where: { id }, data: { deletedAt: new Date() } });
      return m;
    });
  }
}
