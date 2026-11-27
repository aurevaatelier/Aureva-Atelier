import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { AdminGuard } from '../admin/admin.guard';
import { OptionalAuthGuard } from '../common/guards/optional-auth.guard';
import { AdminOrdersController } from './admin-orders.controller';
import { InventoryService } from './inventory.service';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';

@Module({
  imports: [JwtModule.register({})],
  controllers: [OrdersController, AdminOrdersController],
  providers: [OrdersService, InventoryService, OptionalAuthGuard, AdminGuard],
  exports: [OrdersService, InventoryService],
})
export class OrdersModule {}
