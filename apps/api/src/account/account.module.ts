import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CheckoutModule } from '../checkout/checkout.module';
import { CustomerGuard } from '../common/guards/customer.guard';
import { AccountController } from './account.controller';
import { AddressesController } from './addresses.controller';

@Module({
  imports: [CheckoutModule, AuthModule],
  controllers: [AccountController, AddressesController],
  providers: [CustomerGuard],
})
export class AccountModule {}
