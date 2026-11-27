import { Global, Module } from '@nestjs/common';
import { EMAIL_SENDER, NotificationService, ResendSender } from './notification.service';

@Global()
@Module({
  providers: [NotificationService, { provide: EMAIL_SENDER, useClass: ResendSender }],
  exports: [NotificationService],
})
export class NotificationsModule {}
