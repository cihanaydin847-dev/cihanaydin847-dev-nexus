import { HttpStatus, Injectable } from '@nestjs/common'
import {
  DAILY_TRANSFER_LIMIT,
  REFUND_WINDOW_DAYS,
  dynastyCan,
  formatAkce,
  taxOf,
  type BankOverviewDto,
  type DebtsDto,
  type DynastyRole,
  type EconomyOverviewDto,
  type RecipientDto,
  type SavingsMoveInput,
  type TransactionDetailDto,
  type TransferResultDto,
} from '@hanedan/shared'
import { PrismaService, type Tx } from '../core/prisma.service.js'
import { AuditService } from '../core/audit.service.js'
import { AppException, Errors } from '../common/app-exception.js'
import { isUniqueViolation } from '../common/db-errors.js'
import { usernameKey } from '../common/turkish.js'
import type { ClientInfo } from '../common/request.js'
import { LedgerService } from '../economy/ledger.service.js'
import { TaxService } from '../economy/tax.service.js'
import { NotificationsService } from '../notifications/notifications.service.js'
import { PlayersService } from '../players/players.service.js'
import type { LedgerTxType } from '../generated/prisma/enums.js'

const unprocessable = (code: string, message: string) => new AppException(HttpStatus.UNPROCESSABLE_ENTITY, code, message)
const DAY_MS = 86_400_000

/**
 * BANKA — oyuncular arası transfer (vergili), iade, birikim hesabı, hesap dökümü, borç/alacak görünümü, ekonomi göstergeleri.
 * Tüm para hareketleri çift taraflı defterden geçer; para hiçbir işlemde yaratılmaz.
 * Aynı oyuncunun para işlemleri danışma kilidiyle sıraya girer: günlük sınır yarış koşuluyla aşılamaz.
 */
@Injectable()
export class BankService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly tax: TaxService,
    private readonly notifications: NotificationsService,
    private readonly players: PlayersService,
    private readonly audit: AuditService,
  ) {}

  private async lockPlayer(tx: Tx, id: string) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'hanedan:player:' + id}))`
  }

  private async account(db: Tx | PrismaService, profileId: string, kind: 'MAIN' | 'SAVINGS') {
    return db.account.findUnique({ where: { playerId_kind: { playerId: profileId, kind } } })
  }

  /** Son 24 saatte gönderilen transfer toplamı (vergi dahil). */
  private async sentLast24h(db: Tx | PrismaService, accountId: string) {
    const [row] = await db.$queryRaw<Array<{ sent: bigint }>>`
      SELECT coalesce(-sum(e.amount), 0)::bigint AS sent
      FROM ledger_entries e JOIN ledger_transactions t ON t.id = e.transaction_id
      WHERE e.account_id = ${accountId}::uuid AND t.type = 'TRANSFER' AND e.amount < 0 AND e.created_at > now() - interval '24 hours'`
    return row!.sent
  }

  // ---------------------------------------------------------------------------
  // Hesaplar
  // ---------------------------------------------------------------------------

  async overview(userId: string): Promise<BankOverviewDto> {
    const p = await this.players.requireProfile(userId)
    const [main, savings, tax] = await Promise.all([this.ledger.mainAccount(p.id), this.account(this.prisma, p.id, 'SAVINGS'), this.tax.policy()])
    const sent = await this.sentLast24h(this.prisma, main.id)
    const left = BigInt(DAILY_TRANSFER_LIMIT) - sent
    return {
      main: { id: main.id, number: main.number, balance: main.balance.toString() },
      savings: savings ? { id: savings.id, number: savings.number, balance: savings.balance.toString() } : null,
      tax,
      dailyTransferLeft: (left > 0n ? left : 0n).toString(),
    }
  }

  async openSavings(userId: string, client: ClientInfo) {
    const p = await this.players.requireProfile(userId)
    try {
      const a = await this.prisma.account.create({ data: { ownerType: 'PLAYER', kind: 'SAVINGS', playerId: p.id, name: `${p.username} — Birikim` } })
      await this.audit.write({ actorUserId: userId, action: 'bank.savings_open', targetType: 'account', targetId: a.id, client })
    } catch (e) {
      if (isUniqueViolation(e)) throw Errors.conflict('SAVINGS_EXISTS', 'Zaten bir birikim hesabınız var.')
      throw e
    }
    return this.overview(userId)
  }

  /** Ana hesaptan birikime para yatırma (deposit) ya da birikimden ana hesaba çekme (withdraw). */
  async savingsMove(userId: string, direction: 'deposit' | 'withdraw', input: SavingsMoveInput, client: ClientInfo) {
    const p = await this.players.requireProfile(userId)
    await this.prisma.$transaction(async (tx) => {
      await this.lockPlayer(tx, p.id)
      const main = await this.account(tx, p.id, 'MAIN')
      const savings = await this.account(tx, p.id, 'SAVINGS')
      if (!main || !savings) throw Errors.notFound('Önce bir birikim hesabı açın.')
      const amount = BigInt(input.amount)
      const [from, to] = direction === 'deposit' ? [main, savings] : [savings, main]
      const r = await this.ledger.post(tx, {
        type: direction === 'deposit' ? 'SAVINGS_DEPOSIT' : 'SAVINGS_WITHDRAWAL',
        idempotencyKey: `savings:${p.id}:${input.idempotencyKey}`,
        description: direction === 'deposit' ? 'Birikim hesabına para yatırma' : 'Birikim hesabından para çekme',
        initiatedByUserId: userId,
        lines: [
          { accountId: from.id, amount: -amount },
          { accountId: to.id, amount },
        ],
      })
      if (!r.replayed) await this.audit.write({ actorUserId: userId, action: `bank.savings_${direction}`, targetType: 'account', targetId: savings.id, client, meta: { amount: amount.toString() } }, tx)
    })
    return this.overview(userId)
  }

  // ---------------------------------------------------------------------------
  // Transfer ve iade
  // ---------------------------------------------------------------------------

  async resolveRecipient(to: string): Promise<RecipientDto> {
    const raw = to.trim()
    const byNumber = /^hn\d{10}$/i.test(raw)
    const profile = byNumber
      ? (await this.prisma.account.findUnique({ where: { number: raw.toUpperCase() }, select: { kind: true, player: true } }))?.player
      : await this.prisma.playerProfile.findUnique({ where: { usernameKey: usernameKey(raw) } })
    if (!profile) throw Errors.notFound(byNumber ? 'Bu numarada bir oyuncu hesabı yok.' : 'Bu adda bir vatandaş yok.')
    const main = await this.ledger.mainAccount(profile.id)
    return { profileId: profile.id, username: profile.username, avatar: profile.avatar, accountNumber: main.number }
  }

  async transfer(userId: string, input: { to: string; amount: number; description: string; idempotencyKey: string }, client: ClientInfo): Promise<TransferResultDto> {
    const sender = await this.players.requireProfile(userId)
    const key = `transfer:${sender.id}:${input.idempotencyKey}`
    const existing = await this.prisma.ledgerTransaction.findUnique({ where: { idempotencyKey: key } })
    if (existing) return this.transferResult(existing.id, sender.id)

    const to = await this.resolveRecipient(input.to)
    if (to.profileId === sender.id) throw Errors.badRequest('SELF_TRANSFER', 'Kendi hesabınıza transfer yapamazsınız. Birikim için birikim hesabını kullanın.')
    const txId = await this.prisma.$transaction(async (tx) => {
      await this.lockPlayer(tx, sender.id)
      const from = (await this.account(tx, sender.id, 'MAIN'))!
      const { transferTaxBps } = await this.tax.policy(tx)
      const amount = BigInt(input.amount)
      const tax = taxOf(amount, transferTaxBps)
      const total = amount + tax
      const sent = await this.sentLast24h(tx, from.id)
      if (sent + total > BigInt(DAILY_TRANSFER_LIMIT)) {
        const left = BigInt(DAILY_TRANSFER_LIMIT) - sent
        throw unprocessable('DAILY_LIMIT', `Günlük transfer sınırı ${formatAkce(DAILY_TRANSFER_LIMIT)} (vergi dahil). Son 24 saatte kalan hakkınız: ${formatAkce(left > 0n ? left : 0n)}.`)
      }
      const toAccount = (await this.account(tx, to.profileId, 'MAIN'))!
      const lines = [
        { accountId: from.id, amount: -total },
        { accountId: toAccount.id, amount },
      ]
      if (tax > 0n) lines.push({ accountId: await this.tax.treasuryAccountId(tx), amount: tax })
      const desc = input.description.trim()
      const r = await this.ledger.post(tx, {
        type: 'TRANSFER',
        idempotencyKey: key,
        description: `${sender.username} → ${to.username}${desc ? `: ${desc}` : ''}`,
        initiatedByUserId: userId,
        lines,
      })
      if (!r.replayed) {
        await this.notifications.notify(
          {
            userId: (await tx.playerProfile.findUniqueOrThrow({ where: { id: to.profileId }, select: { userId: true } })).userId,
            kind: 'bank.transfer_in',
            title: `${sender.username} sana ${formatAkce(amount)} gönderdi`,
            body: desc ? `Açıklama: ${desc}` : `Hesabına ${formatAkce(amount)} geçti. ${REFUND_WINDOW_DAYS} gün içinde iade edebilirsin.`,
            data: { transactionId: r.transaction.id },
          },
          tx,
        )
        await this.audit.write({ actorUserId: userId, action: 'bank.transfer', targetType: 'ledger_transaction', targetId: r.transaction.id, client, meta: { to: to.profileId, amount: amount.toString(), tax: tax.toString() } }, tx)
      }
      return r.transaction.id
    })
    return this.transferResult(txId, sender.id)
  }

  private async transferResult(txId: string, senderId: string): Promise<TransferResultDto> {
    const t = await this.prisma.ledgerTransaction.findUniqueOrThrow({ where: { id: txId }, include: { entries: { include: { account: true } } } })
    const mine = t.entries.find((e) => e.account.playerId === senderId)!
    const recv = t.entries.find((e) => e.amount > 0n && e.account.ownerType === 'PLAYER')!
    const tax = t.entries.find((e) => e.account.systemCode === 'STATE_TREASURY')?.amount ?? 0n
    const p = await this.prisma.playerProfile.findUniqueOrThrow({ where: { id: recv.account.playerId! } })
    const main = await this.ledger.mainAccount(senderId)
    return {
      transactionId: t.id,
      amount: recv.amount.toString(),
      tax: tax.toString(),
      total: (-mine.amount).toString(),
      to: { profileId: p.id, username: p.username, avatar: p.avatar, accountNumber: recv.account.number },
      balance: main.balance.toString(),
    }
  }

  /** Alıcı, gelen bir transferi süre içinde gönderene iade eder. Kesilen vergi iade edilmez (hazinede kalır). */
  async refund(userId: string, txId: string, reason: string, client: ClientInfo) {
    const p = await this.players.requireProfile(userId)
    await this.prisma.$transaction(async (tx) => {
      await this.lockPlayer(tx, p.id)
      const t = await tx.ledgerTransaction.findUnique({ where: { id: txId }, include: { entries: { include: { account: true } }, reversedBy: { select: { id: true } } } })
      if (!t) throw Errors.notFound('İşlem bulunamadı.')
      const mine = t.entries.find((e) => e.account.playerId === p.id && e.account.kind === 'MAIN' && e.amount > 0n)
      if (t.type !== 'TRANSFER' || !mine) throw Errors.forbidden('Yalnızca size gelen transferleri iade edebilirsiniz.')
      if (t.reversedBy) throw Errors.conflict('ALREADY_REFUNDED', 'Bu transfer zaten iade edildi.')
      if (Date.now() - t.createdAt.getTime() > REFUND_WINDOW_DAYS * DAY_MS) throw Errors.conflict('REFUND_EXPIRED', `Transferler yalnızca ${REFUND_WINDOW_DAYS} gün içinde iade edilebilir.`)
      const sender = t.entries.find((e) => e.amount < 0n && e.account.ownerType === 'PLAYER')!
      await this.ledger.post(tx, {
        type: 'REVERSAL',
        idempotencyKey: `refund:${t.id}`,
        description: `İade: ${p.username} → ${sender.account.name}${reason ? ` (${reason})` : ''}`,
        initiatedByUserId: userId,
        reversesId: t.id,
        lines: [
          { accountId: mine.accountId, amount: -mine.amount },
          { accountId: sender.accountId, amount: mine.amount },
        ],
      })
      const senderUser = await tx.playerProfile.findUniqueOrThrow({ where: { id: sender.account.playerId! }, select: { userId: true } })
      await this.notifications.notify(
        { userId: senderUser.userId, kind: 'bank.refund', title: `${p.username} transferini iade etti`, body: `${formatAkce(mine.amount)} hesabına geri döndü.${reason ? ` Açıklama: ${reason}` : ''} Kesilen transfer vergisi iade edilmez.`, data: { transactionId: t.id } },
        tx,
      )
      await this.audit.write({ actorUserId: userId, action: 'bank.refund', targetType: 'ledger_transaction', targetId: t.id, client, meta: { amount: mine.amount.toString() } }, tx)
    })
    return this.transaction(userId, txId)
  }

  // ---------------------------------------------------------------------------
  // Hesap dökümü ve işlem ayrıntısı
  // ---------------------------------------------------------------------------

  async statement(userId: string, kind: 'MAIN' | 'SAVINGS', limit: number, before?: bigint, types?: LedgerTxType[]) {
    const p = await this.players.requireProfile(userId)
    const a = await this.account(this.prisma, p.id, kind)
    if (!a) throw Errors.notFound('Hesap bulunamadı.')
    return this.ledger.statement(a.id, limit, before, types)
  }

  async transaction(userId: string, txId: string): Promise<TransactionDetailDto> {
    const p = await this.players.requireProfile(userId)
    const t = await this.prisma.ledgerTransaction.findUnique({
      where: { id: txId },
      include: { entries: { include: { account: { include: { player: { select: { username: true } } } } } }, reversedBy: { select: { id: true } } },
    })
    const mine = t?.entries.filter((e) => e.account.playerId === p.id) ?? []
    if (!t || !mine.length) throw Errors.notFound('İşlem bulunamadı.')
    const incomingTransfer = t.type === 'TRANSFER' && mine.some((e) => e.account.kind === 'MAIN' && e.amount > 0n)
    const until = new Date(t.createdAt.getTime() + REFUND_WINDOW_DAYS * DAY_MS)
    return {
      id: t.id,
      type: t.type,
      description: t.description,
      createdAt: t.createdAt.toISOString(),
      lines: t.entries.map((e) => ({
        accountNumber: e.account.ownerType === 'SYSTEM' ? '—' : e.account.number,
        owner: e.account.ownerType === 'SYSTEM' ? (e.account.systemCode === 'MINT' ? 'Hazine' : e.account.name) : (e.account.player?.username ?? e.account.name),
        amount: e.amount.toString(),
      })),
      myAmount: mine.reduce((s, e) => s + e.amount, 0n).toString(),
      reversedBy: t.reversedBy?.id ?? null,
      reverses: t.reversesId,
      canRefund: incomingTransfer && !t.reversedBy && until.getTime() > Date.now(),
      refundableUntil: incomingTransfer ? until.toISOString() : null,
    }
  }

  // ---------------------------------------------------------------------------
  // Borçlar ve ekonomi göstergeleri
  // ---------------------------------------------------------------------------

  async debts(userId: string): Promise<DebtsDto> {
    const p = await this.players.requireProfile(userId)
    const membership = await this.prisma.dynastyMember.findFirst({ where: { playerId: p.id, leftAt: null }, select: { dynastyId: true, role: true } })
    const hireDynasty = membership && dynastyCan(membership.role as DynastyRole, 'HIRE') ? membership.dynastyId : null
    const party = { select: { username: true } }
    const [borrowed, lent, claims, debts] = await Promise.all([
      this.prisma.loan.findMany({ where: { borrowerId: p.id, status: { in: ['ACTIVE', 'DEFAULTED'] } }, include: { lender: party } }),
      this.prisma.loan.findMany({ where: { lenderId: p.id, status: { in: ['ACTIVE', 'DEFAULTED'] } }, include: { borrower: party } }),
      this.prisma.employmentContract.findMany({ where: { employeeId: p.id, owed: { gt: 0n } }, include: { employerPlayer: party, employerDynasty: { select: { name: true } }, employerCompany: { select: { name: true } } } }),
      this.prisma.employmentContract.findMany({
        where: { owed: { gt: 0n }, OR: [{ employerPlayerId: p.id }, ...(hireDynasty ? [{ employerDynastyId: hireDynasty }] : [])] },
        include: { employee: party, employerPlayer: party, employerDynasty: { select: { name: true } }, employerCompany: { select: { name: true } } },
      }),
    ])
    const overdue = (l: { installment: bigint; installmentsDue: number; totalDue: bigint; repaid: bigint }) => {
      const scheduled = l.installment * BigInt(l.installmentsDue)
      const o = (scheduled < l.totalDue ? scheduled : l.totalDue) - l.repaid
      return o > 0n ? o : 0n
    }
    const loansOwed = borrowed.map((l) => ({ loanId: l.id, counterparty: l.lender.username, remaining: (l.totalDue - l.repaid).toString(), overdue: overdue(l).toString(), status: l.status }))
    const loansReceivable = lent.map((l) => ({ loanId: l.id, counterparty: l.borrower.username, remaining: (l.totalDue - l.repaid).toString(), overdue: overdue(l).toString(), status: l.status }))
    const salaryClaims = claims.map((c) => ({ contractId: c.id, employer: c.employerPlayer?.username ?? c.employerDynasty?.name ?? c.employerCompany?.name ?? '—', owed: c.owed.toString(), active: c.status === 'ACTIVE' }))
    const salaryDebts = debts.map((c) => ({ contractId: c.id, employee: c.employee.username, employer: c.employerPlayer?.username ?? c.employerDynasty?.name ?? c.employerCompany?.name ?? '—', owed: c.owed.toString(), active: c.status === 'ACTIVE' }))
    const sum = (xs: string[]) => xs.reduce((s, x) => s + BigInt(x), 0n).toString()
    return {
      // Kişisel borç: aldığın krediler + bireysel işveren olarak ödemediğin maaşlar (hanedan borcu hanedanındır)
      totalDebt: sum([...loansOwed.map((l) => l.remaining), ...debts.filter((c) => c.employerPlayerId === p.id).map((c) => c.owed.toString())]),
      totalClaims: sum([...loansReceivable.map((l) => l.remaining), ...salaryClaims.map((c) => c.owed)]),
      loansOwed,
      loansReceivable,
      salaryClaims,
      salaryDebts,
    }
  }

  async economyOverview(): Promise<EconomyOverviewDto> {
    const [byOwner, flows, loans, citizens, tax, health, treasury, activeCompanies, budgetSum] = await Promise.all([
      this.prisma.$queryRaw<Array<{ owner_type: string; total: bigint }>>`SELECT owner_type::text, coalesce(sum(balance), 0)::bigint AS total FROM accounts WHERE owner_type <> 'SYSTEM' GROUP BY owner_type`,
      this.prisma.$queryRaw<Array<{ tax: bigint; transfers: bigint; salaries: bigint }>>`
        SELECT
          coalesce(sum(e.amount) FILTER (WHERE a.system_code = 'STATE_TREASURY' AND e.amount > 0), 0)::bigint AS tax,
          coalesce(sum(e.amount) FILTER (WHERE t.type = 'TRANSFER' AND e.amount > 0 AND a.owner_type <> 'SYSTEM'), 0)::bigint AS transfers,
          coalesce(-sum(e.amount) FILTER (WHERE t.type = 'SALARY' AND e.amount < 0), 0)::bigint AS salaries
        FROM ledger_entries e
        JOIN ledger_transactions t ON t.id = e.transaction_id
        JOIN accounts a ON a.id = e.account_id
        WHERE e.created_at > now() - interval '24 hours'`,
      this.prisma.$queryRaw<Array<{ active: number; defaulted: number; outstanding: bigint }>>`
        SELECT count(*) FILTER (WHERE status = 'ACTIVE')::int AS active, count(*) FILTER (WHERE status = 'DEFAULTED')::int AS defaulted,
               coalesce(sum(total_due - repaid) FILTER (WHERE status IN ('ACTIVE', 'DEFAULTED')), 0)::bigint AS outstanding
        FROM loans`,
      this.prisma.playerProfile.count(),
      this.tax.policy(),
      this.ledger.health(),
      this.prisma.account.findUniqueOrThrow({ where: { systemCode: 'STATE_TREASURY' }, select: { balance: true } }),
      this.prisma.company.count({ where: { status: 'ACTIVE' } }),
      this.prisma.account.aggregate({ where: { systemCode: { startsWith: 'BUDGET_' } }, _sum: { balance: true } }),
    ])
    const owner = (t: string) => byOwner.find((r) => r.owner_type === t)?.total ?? 0n
    const f = flows[0]!
    const l = loans[0]!
    const budgets = budgetSum._sum.balance ?? 0n
    // Devlet bütçeleri de dolaşımdaki paradır (hazineden aktarılır, hibe/ihaleyle oyunculara geçer)
    const moneySupply = byOwner.reduce((s, r) => s + r.total, 0n) + treasury.balance + budgets
    return {
      moneySupply: moneySupply.toString(),
      playerMoney: owner('PLAYER').toString(),
      dynastyMoney: owner('DYNASTY').toString(),
      companyMoney: owner('COMPANY').toString(),
      partyMoney: owner('PARTY').toString(),
      stateBudgets: budgets.toString(),
      activeCompanies,
      stateTreasury: treasury.balance.toString(),
      taxCollected24h: f.tax.toString(),
      transferVolume24h: f.transfers.toString(),
      salaryVolume24h: f.salaries.toString(),
      activeLoans: l.active,
      loansOutstanding: l.outstanding.toString(),
      defaultedLoans: l.defaulted,
      citizens,
      tax,
      ledgerOk: health.ok,
    }
  }
}
