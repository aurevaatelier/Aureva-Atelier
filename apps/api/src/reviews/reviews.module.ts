import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { AdminGuard } from '../admin/admin.guard';
import { OptionalAuthGuard } from '../common/guards/optional-auth.guard';
import { CloudinaryReviewPhotoStorage, REVIEW_PHOTO_STORAGE } from './review-photo.storage';
import {
  AdminReviewsController,
  CustomerReviewsController,
  ProductReviewsController,
} from './reviews.controller';
import { ReviewRemindersService } from './review-reminders.service';
import { ReviewsService } from './reviews.service';

@Module({
  imports: [JwtModule.register({})],
  controllers: [ProductReviewsController, CustomerReviewsController, AdminReviewsController],
  providers: [
    ReviewsService,
    ReviewRemindersService,
    AdminGuard,
    OptionalAuthGuard,
    { provide: REVIEW_PHOTO_STORAGE, useClass: CloudinaryReviewPhotoStorage },
  ],
  exports: [ReviewsService, ReviewRemindersService],
})
export class ReviewsModule {}
