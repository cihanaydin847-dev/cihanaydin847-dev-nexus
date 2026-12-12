import { Module } from '@nestjs/common'
import { LedgerModule } from '../economy/economy.module.js'
import { NotificationsModule } from '../notifications/notifications.module.js'
import { PayrollService } from './payroll.service.js'

/** Maaş bordrosu çekirdeği: hanedan modülü de (dağılmada sözleşmeleri kapatmak için) bunu kullanır. */
@Module({
  imports: [LedgerModule, NotificationsModule],
  providers: [PayrollService],
  exports: [PayrollService],
})
export class CareersCoreModule {}
