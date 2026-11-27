import { Module } from '@nestjs/common';
import { AdminGuard } from '../admin/admin.guard';
import { AdminHomepageController, HomepageController } from './homepage.controller';
import { CloudinaryHomepageStorage, HOMEPAGE_MEDIA_STORAGE } from './homepage-media.storage';
import { HomepageService } from './homepage.service';

@Module({
  controllers: [HomepageController, AdminHomepageController],
  providers: [
    AdminGuard,
    HomepageService,
    { provide: HOMEPAGE_MEDIA_STORAGE, useClass: CloudinaryHomepageStorage },
  ],
})
export class HomepageModule {}
