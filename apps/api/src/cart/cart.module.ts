import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { OptionalAuthGuard } from '../common/guards/optional-auth.guard';
import { CartController } from './cart.controller';
import { CartService } from './cart.service';

@Module({
  imports: [JwtModule.register({})],
  controllers: [CartController],
  providers: [CartService, OptionalAuthGuard],
  exports: [CartService],
})
export class CartModule {}
