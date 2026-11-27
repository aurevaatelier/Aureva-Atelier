import { Module } from '@nestjs/common';
import { CustomerGuard } from '../common/guards/customer.guard';
import { WishlistController } from './wishlist.controller';
import { WishlistService } from './wishlist.service';

@Module({ controllers: [WishlistController], providers: [WishlistService, CustomerGuard] })
export class WishlistModule {}
