import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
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
import type { AdminRole } from '@prisma/client';
import {
  REVIEW_PHOTO_MAX_BYTES,
  adminReviewQuerySchema,
  reviewAdminDeleteSchema,
  reviewInputSchema,
  reviewListQuerySchema,
  reviewModerationSchema,
  reviewPhotoModerationSchema,
  reviewReportResolutionSchema,
  reviewReminderDismissSchema,
  reviewReportSchema,
  reviewResponseSchema,
  type AdminReviewQuery,
  type ReviewListQuery,
  type ReviewModerationAction,
  type ReviewReportReason,
} from '@aureva/shared';
import type { Request } from 'express';
import { z } from 'zod';
import { AdminGuard, AdminRoles } from '../admin/admin.guard';
import type { AdminRequest } from '../admin/admin.guard';
import type { JwtPayload } from '../auth/jwt.strategy';
import { Public } from '../common/decorators/public.decorator';
import { BusinessError } from '../common/errors';
import { CustomerGuard } from '../common/guards/customer.guard';
import { OptionalAuthGuard } from '../common/guards/optional-auth.guard';
import type { MaybeAuthedRequest } from '../common/guards/optional-auth.guard';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { rl } from '../common/rate-limit';
import { PrismaService } from '../prisma/prisma.service';
import { ReviewRemindersService } from './review-reminders.service';
import { ReviewsService, type ModeratorActor } from './reviews.service';

type UserRequest = Request & { user: JwtPayload };
type ReviewBody = { rating: number; title: string; body: string; photoIds: string[] };

const galleryQuery = z.object({ page: z.coerce.number().int().min(1).max(200).default(1) });
const prefsSchema = z.object({ reviewEmails: z.boolean() });

/** Public: published reviews only. A signed-in customer also sees their own vote/report state. */
@Public()
@UseGuards(OptionalAuthGuard)
@Controller('products/:productId/reviews')
export class ProductReviewsController {
  constructor(private readonly reviews: ReviewsService) {}

  @Get()
  list(
    @Param('productId') productId: string,
    @Query(new ZodValidationPipe(reviewListQuerySchema)) q: ReviewListQuery,
    @Req() req: MaybeAuthedRequest,
  ) {
    return this.reviews.list(productId, q, req.user?.type === 'user' ? req.user.sub : null);
  }

  @Get('summary')
  summary(@Param('productId') productId: string) {
    return this.reviews.summary(productId);
  }

  @Get('photos')
  photos(
    @Param('productId') productId: string,
    @Query(new ZodValidationPipe(galleryQuery)) q: { page: number },
  ) {
    return this.reviews.gallery(productId, q.page);
  }
}

/** Customer-only review actions. Identity always comes from the token, never from the body. */
@UseGuards(CustomerGuard)
@Controller()
export class CustomerReviewsController {
  constructor(
    private readonly reviews: ReviewsService,
    private readonly reminders: ReviewRemindersService,
  ) {}

  /** Homepage review popup: this customer's due reminders only. Private, never cached. */
  @Get('account/review-reminders')
  @Header('Cache-Control', 'private, no-store')
  @Throttle({ default: { limit: rl(30), ttl: 60_000 } })
  dueReminders(@Req() req: UserRequest) {
    return this.reminders.due(req.user.sub);
  }

  @Post('account/review-reminders/dismiss')
  @HttpCode(200)
  @Throttle({ default: { limit: rl(30), ttl: 60_000 } })
  dismissReminders(
    @Body(new ZodValidationPipe(reviewReminderDismissSchema)) body: { ids: string[] },
    @Req() req: UserRequest,
  ) {
    return this.reminders.dismiss(req.user.sub, body.ids);
  }

  @Post('account/review-reminders/:id/shown')
  @HttpCode(200)
  @Throttle({ default: { limit: rl(30), ttl: 60_000 } })
  reminderShown(@Param('id') id: string, @Req() req: UserRequest) {
    return this.reminders.shown(req.user.sub, id);
  }

  @Post('account/review-reminders/:id/dismiss')
  @HttpCode(200)
  @Throttle({ default: { limit: rl(30), ttl: 60_000 } })
  dismissReminder(@Param('id') id: string, @Req() req: UserRequest) {
    return this.reminders.dismissOne(req.user.sub, id);
  }

  @Post('products/:productId/reviews')
  @Throttle({ default: { limit: rl(10), ttl: 60_000 } })
  create(
    @Param('productId') productId: string,
    @Body(new ZodValidationPipe(reviewInputSchema)) body: ReviewBody,
    @Req() req: UserRequest,
  ) {
    return this.reviews.create(req.user.sub, productId, body);
  }

  @Patch('reviews/:reviewId')
  @Throttle({ default: { limit: rl(20), ttl: 60_000 } })
  update(
    @Param('reviewId') reviewId: string,
    @Body(new ZodValidationPipe(reviewInputSchema)) body: ReviewBody,
    @Req() req: UserRequest,
  ) {
    return this.reviews.update(req.user.sub, reviewId, body);
  }

  @Delete('reviews/:reviewId')
  @Throttle({ default: { limit: rl(20), ttl: 60_000 } })
  async remove(@Param('reviewId') reviewId: string, @Req() req: UserRequest) {
    await this.reviews.remove(req.user.sub, reviewId);
    return { deleted: true };
  }

  @Post('reviews/photos')
  @Throttle({ default: { limit: rl(20), ttl: 60_000 } })
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: REVIEW_PHOTO_MAX_BYTES, files: 1 } }),
  )
  upload(
    @UploadedFile() file: { buffer: Buffer; mimetype: string; size: number } | undefined,
    @Req() req: UserRequest,
  ) {
    if (!file)
      throw new BusinessError('NO_FILE', 'Attach a photo in the "file" field.', undefined, 400);
    return this.reviews.uploadPhoto(req.user.sub, file);
  }

  @Delete('reviews/photos/:photoId')
  async removePhoto(@Param('photoId') photoId: string, @Req() req: UserRequest) {
    await this.reviews.removePendingPhoto(req.user.sub, photoId);
    return { deleted: true };
  }

  @Post('reviews/:reviewId/helpful')
  @HttpCode(200)
  @Throttle({ default: { limit: rl(30), ttl: 60_000 } })
  helpful(@Param('reviewId') reviewId: string, @Req() req: UserRequest) {
    return this.reviews.vote(req.user.sub, reviewId, true);
  }

  @Delete('reviews/:reviewId/helpful')
  @Throttle({ default: { limit: rl(30), ttl: 60_000 } })
  unhelpful(@Param('reviewId') reviewId: string, @Req() req: UserRequest) {
    return this.reviews.vote(req.user.sub, reviewId, false);
  }

  @Post('reviews/:reviewId/report')
  @HttpCode(200)
  @Throttle({ default: { limit: rl(10), ttl: 60_000 } })
  report(
    @Param('reviewId') reviewId: string,
    @Body(new ZodValidationPipe(reviewReportSchema))
    body: { reason: ReviewReportReason; details?: string },
    @Req() req: UserRequest,
  ) {
    return this.reviews.report(req.user.sub, reviewId, body.reason, body.details);
  }

  @Get('account/reviews')
  account(@Req() req: UserRequest) {
    return this.reviews.account(req.user.sub);
  }

  @Get('account/reviews/eligible')
  eligible(@Req() req: UserRequest) {
    return this.reviews.eligible(req.user.sub);
  }

  @Get('account/review-preferences')
  prefs(@Req() req: UserRequest) {
    return this.reviews.preferences(req.user.sub);
  }

  @Patch('account/review-preferences')
  setPrefs(
    @Body(new ZodValidationPipe(prefsSchema)) body: { reviewEmails: boolean },
    @Req() req: UserRequest,
  ) {
    return this.reviews.setPreferences(req.user.sub, body.reviewEmails);
  }
}

const MODERATE: AdminRole[] = ['SUPER_ADMIN', 'MANAGER'];

/**
 * Post-publication moderation. Any active admin can read; SUPER_ADMIN / MANAGER can act (hide with
 * a reason, restore, remove photos with a reason, respond, resolve reports, delete with a reason;
 * approve/reject remain only for legacy PENDING reviews). Every action is logged
 * (review moderation log + audit log). There is no endpoint that edits a customer's text or rating.
 */
@UseGuards(AdminGuard)
@Controller('admin/reviews')
export class AdminReviewsController {
  constructor(
    private readonly reviews: ReviewsService,
    private readonly prisma: PrismaService,
  ) {}

  private async actor(req: AdminRequest): Promise<ModeratorActor> {
    const a = await this.prisma.adminUser.findUnique({
      where: { id: req.admin.id },
      select: { name: true },
    });
    return {
      id: req.admin.id,
      name: a?.name ?? null,
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    };
  }

  @Get()
  list(@Query(new ZodValidationPipe(adminReviewQuerySchema)) q: AdminReviewQuery) {
    return this.reviews.adminList(q);
  }

  @Get(':reviewId')
  detail(@Param('reviewId') reviewId: string) {
    return this.reviews.adminDetail(reviewId);
  }

  @Patch(':reviewId/moderation')
  @AdminRoles(...MODERATE)
  @Throttle({ default: { limit: rl(120), ttl: 60_000 } })
  async moderate(
    @Param('reviewId') reviewId: string,
    @Body(new ZodValidationPipe(reviewModerationSchema))
    body: { action: ReviewModerationAction; reason?: string },
    @Req() req: AdminRequest,
  ) {
    return this.reviews.moderate(reviewId, body.action, body.reason, await this.actor(req));
  }

  @Post(':reviewId/response')
  @HttpCode(200)
  @AdminRoles(...MODERATE)
  @Throttle({ default: { limit: rl(60), ttl: 60_000 } })
  async respond(
    @Param('reviewId') reviewId: string,
    @Body(new ZodValidationPipe(reviewResponseSchema)) body: { response: string },
    @Req() req: AdminRequest,
  ) {
    return this.reviews.respond(reviewId, body.response, await this.actor(req));
  }

  @Patch(':reviewId/photos/:photoId')
  @AdminRoles(...MODERATE)
  async photo(
    @Param('reviewId') reviewId: string,
    @Param('photoId') photoId: string,
    @Body(new ZodValidationPipe(reviewPhotoModerationSchema))
    body: { hidden: boolean; reason?: string },
    @Req() req: AdminRequest,
  ) {
    return this.reviews.setPhotoHidden(
      reviewId,
      photoId,
      body.hidden,
      await this.actor(req),
      body.reason,
    );
  }

  @Patch(':reviewId/reports')
  @AdminRoles(...MODERATE)
  async reports(
    @Param('reviewId') reviewId: string,
    @Body(new ZodValidationPipe(reviewReportResolutionSchema))
    body: { action: 'resolve' | 'dismiss' },
    @Req() req: AdminRequest,
  ) {
    return this.reviews.resolveReports(reviewId, body.action, await this.actor(req));
  }

  @Delete(':reviewId')
  @AdminRoles(...MODERATE)
  async remove(
    @Param('reviewId') reviewId: string,
    @Body(new ZodValidationPipe(reviewAdminDeleteSchema)) body: { reason: string },
    @Req() req: AdminRequest,
  ) {
    await this.reviews.adminDelete(reviewId, body.reason, await this.actor(req));
    return { deleted: true };
  }
}
