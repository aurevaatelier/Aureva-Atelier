import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import {
  HOMEPAGE_IMAGE_MAX_BYTES,
  homepageDraftPatchSchema,
  homepageMediaQuerySchema,
  homepageMediaUpdateSchema,
  homepagePublishSchema,
  homepageReorderSchema,
  homepageRollbackSchema,
  homepageSectionCreateSchema,
  homepageSectionUpdateSchema,
  homepageVideoFinalizeSchema,
  plainText,
  stripControlChars,
  type HomepageAdminState,
  type HomepageBanner,
  type HomepageDraftPatch,
  type PublicHomepage,
} from '@aureva/shared';
import type { AdminRole } from '@prisma/client';
import { Inject } from '@nestjs/common';
import { z } from 'zod';
import { AdminGuard, AdminRoles } from '../admin/admin.guard';
import type { AdminRequest } from '../admin/admin.guard';
import { Public } from '../common/decorators/public.decorator';
import { BusinessError } from '../common/errors';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { rl } from '../common/rate-limit';
import { PrismaService } from '../prisma/prisma.service';
import {
  HOMEPAGE_MEDIA_STORAGE,
  assertHomepageImage,
  type HomepageMediaStorage,
} from './homepage-media.storage';
import { HomepageService, type Actor } from './homepage.service';

/** Storefront: the published homepage only. Drafts are never reachable from here. */
@Public()
@Controller('homepage')
export class HomepageController {
  constructor(private readonly homepage: HomepageService) {}

  @Get()
  get(): Promise<PublicHomepage> {
    return this.homepage.publicHomepage();
  }
}

interface UploadedMedia {
  buffer: Buffer;
  size: number;
  mimetype: string;
  originalname: string;
}

const WRITE: AdminRole[] = ['SUPER_ADMIN', 'MANAGER'];
const uploadMetaSchema = z.object({ altText: plainText(200).optional() });
const fileNameOf = (name: string | undefined, fallback: string) =>
  stripControlChars(name ?? '')
    .replace(/[/\\]/g, '')
    .trim()
    .slice(0, 200) || fallback;

/**
 * Homepage management. Reads: any active admin. Writes: SUPER_ADMIN / MANAGER, rate limited and
 * written to the audit log. Every draft edit is validated against the shared content schema.
 */
@UseGuards(AdminGuard)
@Controller('admin/homepage')
export class AdminHomepageController {
  constructor(
    private readonly homepage: HomepageService,
    private readonly prisma: PrismaService,
    @Inject(HOMEPAGE_MEDIA_STORAGE) private readonly storage: HomepageMediaStorage,
  ) {}

  @Get()
  state(): Promise<HomepageAdminState> {
    return this.homepage.adminState();
  }

  /** The draft resolved exactly as the storefront would render it. */
  @Get('preview')
  preview(): Promise<PublicHomepage> {
    return this.homepage.previewHomepage();
  }

  // ───────────── draft ─────────────

  @Patch()
  @AdminRoles(...WRITE)
  @Throttle({ default: { limit: rl(120), ttl: 60_000 } })
  async patch(
    @Body(new ZodValidationPipe(homepageDraftPatchSchema)) body: HomepageDraftPatch,
    @Req() req: AdminRequest,
  ): Promise<HomepageAdminState> {
    const actor = await this.actor(req);
    await this.homepage.patchDraft(body, actor);
    await this.audit(req, 'homepage.draft.update', null, {
      fields: Object.keys(body).filter((k) => k !== 'baseVersion'),
    });
    return this.homepage.adminState();
  }

  @Post('sections')
  @AdminRoles(...WRITE)
  @Throttle({ default: { limit: rl(60), ttl: 60_000 } })
  async createSection(
    @Body(new ZodValidationPipe(homepageSectionCreateSchema))
    body: { duplicateOf: string } | { banner: HomepageBanner; enabled: boolean },
    @Req() req: AdminRequest,
  ): Promise<HomepageAdminState & { createdId: string }> {
    const id = await this.homepage.createSection(body, await this.actor(req));
    await this.audit(
      req,
      'homepage.section.create',
      id,
      'duplicateOf' in body ? { duplicateOf: body.duplicateOf } : {},
    );
    return { ...(await this.homepage.adminState()), createdId: id };
  }

  @Patch('sections/:id')
  @AdminRoles(...WRITE)
  @Throttle({ default: { limit: rl(120), ttl: 60_000 } })
  async updateSection(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(homepageSectionUpdateSchema))
    body: { enabled?: boolean; banner?: HomepageBanner },
    @Req() req: AdminRequest,
  ): Promise<HomepageAdminState> {
    await this.homepage.updateSection(id, body, await this.actor(req));
    await this.audit(req, 'homepage.section.update', id, { fields: Object.keys(body) });
    return this.homepage.adminState();
  }

  @Delete('sections/:id')
  @AdminRoles(...WRITE)
  @Throttle({ default: { limit: rl(60), ttl: 60_000 } })
  async deleteSection(
    @Param('id') id: string,
    @Req() req: AdminRequest,
  ): Promise<HomepageAdminState> {
    await this.homepage.deleteSection(id, await this.actor(req));
    await this.audit(req, 'homepage.section.delete', id, {});
    return this.homepage.adminState();
  }

  @Patch('reorder')
  @AdminRoles(...WRITE)
  @Throttle({ default: { limit: rl(120), ttl: 60_000 } })
  async reorder(
    @Body(new ZodValidationPipe(homepageReorderSchema)) body: { ids: string[] },
    @Req() req: AdminRequest,
  ): Promise<HomepageAdminState> {
    await this.homepage.reorder(body.ids, await this.actor(req));
    await this.audit(req, 'homepage.section.reorder', null, { ids: body.ids });
    return this.homepage.adminState();
  }

  @Post('discard')
  @HttpCode(200)
  @AdminRoles(...WRITE)
  @Throttle({ default: { limit: rl(20), ttl: 60_000 } })
  async discard(@Req() req: AdminRequest): Promise<HomepageAdminState> {
    await this.homepage.discardDraft(await this.actor(req));
    await this.audit(req, 'homepage.draft.discard', null, {});
    return this.homepage.adminState();
  }

  // ───────────── publishing ─────────────

  @Post('publish')
  @HttpCode(200)
  @AdminRoles(...WRITE)
  @Throttle({ default: { limit: rl(20), ttl: 60_000 } })
  async publish(
    @Body(new ZodValidationPipe(homepagePublishSchema))
    body: { baseVersion: number; note?: string },
    @Req() req: AdminRequest,
  ): Promise<HomepageAdminState> {
    const { version } = await this.homepage.publish(
      body.baseVersion,
      body.note,
      await this.actor(req),
    );
    await this.audit(req, 'homepage.publish', String(version), { version });
    return this.homepage.adminState();
  }

  @Post('rollback')
  @HttpCode(200)
  @AdminRoles(...WRITE)
  @Throttle({ default: { limit: rl(20), ttl: 60_000 } })
  async rollback(
    @Body(new ZodValidationPipe(homepageRollbackSchema)) body: { revisionId: string },
    @Req() req: AdminRequest,
  ): Promise<HomepageAdminState> {
    const { version } = await this.homepage.rollback(body.revisionId, await this.actor(req));
    await this.audit(req, 'homepage.rollback', String(version), {
      revisionId: body.revisionId,
      version,
    });
    return this.homepage.adminState();
  }

  // ───────────── media library ─────────────

  @Get('media')
  media(
    @Query(new ZodValidationPipe(homepageMediaQuerySchema))
    q: z.infer<typeof homepageMediaQuerySchema>,
  ) {
    return this.homepage.listMedia(q);
  }

  /** Image upload through the API: size limit, real file-signature check, then Cloudinary. */
  @Post('media')
  @AdminRoles(...WRITE)
  @Throttle({ default: { limit: rl(30), ttl: 60_000 } })
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: HOMEPAGE_IMAGE_MAX_BYTES, files: 1 } }),
  )
  async uploadImage(
    @UploadedFile() file: UploadedMedia | undefined,
    @Body(new ZodValidationPipe(uploadMetaSchema)) body: { altText?: string },
    @Req() req: AdminRequest,
  ) {
    if (!file)
      throw new BusinessError('NO_FILE', 'Attach an image in the "file" field.', undefined, 400);
    assertHomepageImage(file);
    if (!this.storage.isConfigured()) {
      throw new BusinessError(
        'CLOUDINARY_NOT_CONFIGURED',
        'Media storage is not configured.',
        undefined,
        503,
      );
    }
    const stored = await this.storage.uploadImage(file.buffer);
    const item = await this.homepage.createImage(
      stored,
      fileNameOf(file.originalname, 'image'),
      body.altText ?? '',
      await this.actor(req),
    );
    await this.audit(req, 'homepage.media.upload', item.id, {
      kind: 'IMAGE',
      publicId: stored.publicId,
      bytes: stored.bytes,
    });
    return item;
  }

  /** A short-lived signed ticket for uploading one video straight to Cloudinary. */
  @Post('media/video-ticket')
  @HttpCode(200)
  @AdminRoles(...WRITE)
  @Throttle({ default: { limit: rl(20), ttl: 60_000 } })
  async videoTicket(@Req() req: AdminRequest) {
    const ticket = this.storage.createVideoTicket();
    await this.audit(req, 'homepage.media.video_ticket', null, { publicId: ticket.publicId });
    return {
      uploadUrl: ticket.uploadUrl,
      fields: ticket.fields,
      maxBytes: ticket.maxBytes,
      expiresAt: ticket.expiresAt,
    };
  }

  @Post('media/video')
  @AdminRoles(...WRITE)
  @Throttle({ default: { limit: rl(20), ttl: 60_000 } })
  async finalizeVideo(
    @Body(new ZodValidationPipe(homepageVideoFinalizeSchema))
    body: { publicId: string; fileName?: string; altText?: string },
    @Req() req: AdminRequest,
  ) {
    const item = await this.homepage.finalizeVideo(
      body.publicId,
      body.fileName || 'video',
      body.altText ?? '',
      await this.actor(req),
    );
    await this.audit(req, 'homepage.media.upload', item.id, {
      kind: 'VIDEO',
      publicId: body.publicId,
      bytes: item.bytes,
    });
    return item;
  }

  @Post('media/:id/refresh')
  @HttpCode(200)
  @Throttle({ default: { limit: rl(60), ttl: 60_000 } })
  refresh(@Param('id') id: string) {
    return this.homepage.refreshMedia(id);
  }

  @Patch('media/:id')
  @AdminRoles(...WRITE)
  async updateMedia(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(homepageMediaUpdateSchema)) body: { altText: string },
    @Req() req: AdminRequest,
  ) {
    const item = await this.homepage.updateMedia(id, body.altText);
    await this.audit(req, 'homepage.media.update', id, {});
    return item;
  }

  @Delete('media/:id')
  @AdminRoles(...WRITE)
  @Throttle({ default: { limit: rl(30), ttl: 60_000 } })
  async deleteMedia(@Param('id') id: string, @Req() req: AdminRequest) {
    const m = await this.homepage.deleteMedia(id);
    await this.audit(req, 'homepage.media.delete', id, { publicId: m.publicId });
    return { deleted: true };
  }

  // ───────────── helpers ─────────────

  private async actor(req: AdminRequest): Promise<Actor> {
    const a = await this.prisma.adminUser.findUnique({
      where: { id: req.admin.id },
      select: { name: true },
    });
    return { id: req.admin.id, name: a?.name ?? null };
  }

  private audit(req: AdminRequest, action: string, entityId: string | null, metadata: object) {
    return this.prisma.auditLog.create({
      data: {
        adminUserId: req.admin.id,
        action,
        entityType: 'Homepage',
        entityId,
        metadata,
        ip: req.ip,
        userAgent: req.headers['user-agent'],
      },
    });
  }
}
