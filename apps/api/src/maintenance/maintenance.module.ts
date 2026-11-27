import { Global, Module } from '@nestjs/common';
import { OrdersModule } from '../orders/orders.module';
import { MaintenanceService } from './maintenance.service';

@Global()
@Module({ imports: [OrdersModule], providers: [MaintenanceService], exports: [MaintenanceService] })
export class MaintenanceModule {}
