import { Module } from '@nestjs/common';
import { AdminCatalogController } from './admin-catalog.controller';
import { AdminCommerceController } from './admin-commerce.controller';
import { AdminGuard } from './admin.guard';
import { AdminProductsController } from './admin-products.controller';
import { ImageStorageService } from './image-storage.service';

@Module({
  controllers: [AdminCatalogController, AdminCommerceController, AdminProductsController],
  providers: [AdminGuard, ImageStorageService],
})
export class AdminModule {}
