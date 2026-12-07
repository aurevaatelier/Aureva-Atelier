import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { AdminGuard } from '../admin/admin.guard';
import { ReviewsModule } from '../reviews/reviews.module';
import { OptionalAuthGuard } from '../common/guards/optional-auth.guard';
import { AdminOrdersController } from './admin-orders.controller';
import { GuestOrderLinkingService } from './guest-order-linking.service';
import { InventoryService } from './inventory.service';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';

@Module({
  imports: [JwtModule.register({}), ReviewsModule],
  controllers: [OrdersController, AdminOrdersController],
  providers: [
    OrdersService,
    InventoryService,
    GuestOrderLinkingService,
    OptionalAuthGuard,
    AdminGuard,
  ],
  exports: [OrdersService, InventoryService, GuestOrderLinkingService],
})
export class OrdersModule {}
