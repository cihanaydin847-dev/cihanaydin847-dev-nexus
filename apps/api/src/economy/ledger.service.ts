import { HttpStatus, Injectable } from '@nestjs/common'
import { PrismaService, type Tx } from '../core/prisma.service.js'
import { AppException, Errors } from '../common/app-exception.js'
import { isCheckViolation } from '../common/db-errors.js'
import type { LedgerTxType } from '../generated/prisma/enums.js'

export interface LedgerLine {
  accountId: string
  amount: bigint
}

export interface PostInput {
  type: LedgerTxType
  /** Aynı anahtarla ikinci kez gelen işlem yeniden işlenmez, ilk işlem döner. */
  idempotencyKey: string
  description: string
  lines: LedgerLine[]
  initiatedByUserId?: string | null
  reversesId?: string | null
}

/**
 * Çift taraflı defter. Tüm para hareketleri buradan geçer.
 *  - Satırların toplamı sıfır olmalıdır (veritabanı da COMMIT anında denetler).
 *  - Bakiye güncellemesi veritabanı tetikleyicisiyle, satır eklenirken atomik yapılır.
 *  - Oyuncu hesapları eksiye düşemez (CHECK kısıtı).
 *  - İdempotency anahtarı aynı işlemin iki kez işlenmesini engeller.
 */
@Injectable()
export class LedgerService {
  constructor(private readonly prisma: PrismaService) {}

  async post(tx: Tx, input: PostInput) {
    if (input.lines.length < 2) throw new Error('Defter işlemi en az iki satır içermeli')
    if (input.lines.some((l) => l.amount === 0n)) throw new Error('Defter satırı sıfır olamaz')
    const sum = input.lines.reduce((a, l) => a + l.amount, 0n)
    if (sum !== 0n) throw new Error(`Defter dengesiz (toplam ${sum})`)

    const existing = await tx.ledgerTransaction.findUnique({ where: { idempotencyKey: input.idempotencyKey } })
    if (existing) return { transaction: existing, replayed: true }

    // Kilitlenme (deadlock) riskini azaltmak için hesaplar her zaman aynı sırayla güncellenir
    const lines = [...input.lines].sort((a, b) => a.accountId.localeCompare(b.accountId))
    try {
      const transaction = await tx.ledgerTransaction.create({
        data: {
          type: input.type,
          idempotencyKey: input.idempotencyKey,
          description: input.description.slice(0, 200),
          initiatedByUserId: input.initiatedByUserId ?? null,
          reversesId: input.reversesId ?? null,
        },
      })
      for (const l of lines) {
        await tx.ledgerEntry.create({ data: { transactionId: transaction.id, accountId: l.accountId, amount: l.amount } })
      }
      return { transaction, replayed: false }
    } catch (e) {
      if (isCheckViolation(e, 'accounts_balance_nonnegative')) {
        throw new AppException(HttpStatus.UNPROCESSABLE_ENTITY, 'INSUFFICIENT_FUNDS', 'Hesap bakiyesi bu işlem için yetersiz.')
      }
      throw e
    }
  }

  async systemAccountId(tx: Tx, code: 'MINT') {
    const a = await tx.account.findUnique({ where: { systemCode: code }, select: { id: true } })
    if (!a) throw new Error(`Sistem hesabı yok: ${code}`)
    return a.id
  }

  async health() {
    // sum() PostgreSQL'de numeric döner; metin olarak karşılaştırılır (taşma ve tip farkı olmasın)
    const [row] = await this.prisma.$queryRaw<Array<{ total: string; mismatched: number; unbalanced: number }>>`
      SELECT total_balance::text AS total, mismatched_accounts::int AS mismatched, unbalanced_transactions::int AS unbalanced
      FROM ledger_health`
    return {
      totalBalance: row!.total,
      mismatchedAccounts: row!.mismatched,
      unbalancedTransactions: row!.unbalanced,
      ok: row!.total === '0' && row!.mismatched === 0 && row!.unbalanced === 0,
    }
  }

  async mainAccount(profileId: string) {
    const a = await this.prisma.account.findUnique({ where: { playerId_kind: { playerId: profileId, kind: 'MAIN' } } })
    if (!a) throw Errors.notFound('Banka hesabı bulunamadı.')
    return a
  }

  /** Hesap dökümü: her satır için karşı taraf adı ile birlikte. */
  async statement(accountId: string, limit: number, before?: bigint, types?: LedgerTxType[]) {
    const entries = await this.prisma.ledgerEntry.findMany({
      where: { accountId, ...(before ? { id: { lt: before } } : {}), ...(types?.length ? { transaction: { type: { in: types } } } : {}) },
      orderBy: { id: 'desc' },
      take: limit,
      include: {
        transaction: {
          include: {
            entries: {
              where: { accountId: { not: accountId } },
              select: { account: { select: { ownerType: true, name: true, systemCode: true, player: { select: { username: true } } } } },
            },
          },
        },
      },
    })
    return entries.map((e) => {
      // Çok satırlı işlemlerde (ör. vergi kesintili transfer) karşı taraf olarak sistem dışı hesap gösterilir
      const others = e.transaction.entries.map((x) => x.account)
      const other = others.find((a) => a.ownerType !== 'SYSTEM') ?? others[0]
      const counterparty = !other ? null : other.systemCode === 'MINT' ? 'Hazine' : (other.player?.username ?? other.name)
      return {
        id: e.id.toString(),
        transactionId: e.transactionId,
        type: e.transaction.type,
        description: e.transaction.description,
        amount: e.amount.toString(),
        balanceAfter: e.balanceAfter.toString(),
        counterparty,
        createdAt: e.createdAt.toISOString(),
      }
    })
  }
}
