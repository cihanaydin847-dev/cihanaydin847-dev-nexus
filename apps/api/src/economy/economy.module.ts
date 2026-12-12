import { Module } from '@nestjs/common'
import { LedgerService } from './ledger.service.js'
import { TaxService } from './tax.service.js'

/** Defter ve vergi servisleri: diğer modüller para hareketleri için bunları kullanır. */
@Module({ providers: [LedgerService, TaxService], exports: [LedgerService, TaxService] })
export class LedgerModule {}
