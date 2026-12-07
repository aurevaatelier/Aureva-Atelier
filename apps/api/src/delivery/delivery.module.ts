import { Module } from '@nestjs/common';
import { DeliveryRulesService } from './delivery-rules.service';
import { DeliveryController } from './delivery.controller';

@Module({
  controllers: [DeliveryController],
  providers: [DeliveryRulesService],
  exports: [DeliveryRulesService],
})
export class DeliveryModule {}
