import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { newsletterSchema, type NewsletterInput } from '@aureva/shared';
import { Public } from '../common/decorators/public.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { PrismaService } from '../prisma/prisma.service';

@Public()
@Throttle({ default: { limit: 5, ttl: 60_000 } })
@Controller('newsletter')
export class NewsletterController {
  constructor(private readonly prisma: PrismaService) {}

  /** Idempotent: re-subscribing an existing address succeeds without revealing it exists. */
  @Post('subscribe')
  @HttpCode(200)
  async subscribe(@Body(new ZodValidationPipe(newsletterSchema)) body: NewsletterInput) {
    await this.prisma.newsletterSubscriber.upsert({
      where: { email: body.email },
      update: { unsubscribedAt: null },
      create: { email: body.email, source: body.source },
    });
    return { subscribed: true };
  }
}
