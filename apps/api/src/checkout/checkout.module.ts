import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { CartModule } from '../cart/cart.module';
import { OptionalAuthGuard } from '../common/guards/optional-auth.guard';
import { DeliveryModule } from '../delivery/delivery.module';
import { OrdersModule } from '../orders/orders.module';
import { CheckoutController } from './checkout.controller';
import { CheckoutService } from './checkout.service';

@Module({
  imports: [JwtModule.register({}), CartModule, OrdersModule, DeliveryModule],
  controllers: [CheckoutController],
  providers: [CheckoutService, OptionalAuthGuard],
  exports: [CheckoutService],
})
export class CheckoutModule {}
