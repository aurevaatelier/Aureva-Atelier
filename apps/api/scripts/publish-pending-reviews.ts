/**
 * One-off move to automatic review publishing: publishes PENDING reviews (written while admin
 * approval was required) that pass every check a new review passes - delivered purchase by the
 * reviewer, rating 1-5, text length and spam rules, no open reports, photos owned by the reviewer.
 * Reviews that fail stay PENDING for an admin (the reason is printed). REJECTED and HIDDEN reviews
 * are never touched, and nothing is deleted.
 *
 *   npx ts-node scripts/publish-pending-reviews.ts           # dry run: lists what would happen
 *   npx ts-node scripts/publish-pending-reviews.ts --apply   # publish the eligible ones
 *
 * Uses DATABASE_URL from apps/api/.env (or the environment). Safe to run more than once.
 */
import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../src/app.module';
import { ReviewsService } from '../src/reviews/reviews.service';

async function main() {
  const apply = process.argv.includes('--apply');
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  try {
    const res = await app.get(ReviewsService).publishEligiblePending(apply);
    console.log(JSON.stringify({ mode: apply ? 'apply' : 'dry-run', ...res }, null, 2));
  } finally {
    await app.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
