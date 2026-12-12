import { Injectable } from '@nestjs/common'
import { taxOf, type TaxPolicyDto } from '@hanedan/shared'
import { PrismaService, type Tx } from '../core/prisma.service.js'

/**
 * Vergi politikası ve Devlet Hazinesi. Oranlar veritabanındaki tek satırdan okunur (sınırlar CHECK kısıtıyla zorunlu);
 * Bu satırı yalnızca Meclisin kabul ettiği vergi kanunu (ve faiz tavanı için Merkez Bankası Başkanı) değiştirir.
 */
@Injectable()
export class TaxService {
  constructor(private readonly prisma: PrismaService) {}

  async policy(db: Tx | PrismaService = this.prisma): Promise<TaxPolicyDto> {
    const p = await db.taxPolicy.findUniqueOrThrow({ where: { id: 1 } })
    return { transferTaxBps: p.transferTaxBps, incomeTaxBps: p.incomeTaxBps, updatedAt: p.updatedAt.toISOString() }
  }

  async treasuryAccountId(db: Tx | PrismaService = this.prisma) {
    const a = await db.account.findUnique({ where: { systemCode: 'STATE_TREASURY' }, select: { id: true } })
    if (!a) throw new Error('Devlet Hazinesi hesabı yok')
    return a.id
  }

  /** Maaş/gelir için defter satırları: işveren brüt öder, çalışan net alır, fark hazineye gider. */
  async incomeLines(tx: Tx, from: string, to: string, gross: bigint) {
    const { incomeTaxBps } = await this.policy(tx)
    const tax = taxOf(gross, incomeTaxBps)
    const lines = [
      { accountId: from, amount: -gross },
      { accountId: to, amount: gross - tax },
    ]
    if (tax > 0n) lines.push({ accountId: await this.treasuryAccountId(tx), amount: tax })
    return { lines, tax, net: gross - tax }
  }
}
