import { HttpStatus, Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common'
import {
  LOAN_DEFAULT_AFTER_MISSES,
  LOAN_DEFAULT_REPUTATION_PENALTY,
  LOAN_INSTALLMENT_HOURS,
  LOAN_OFFER_TTL_DAYS,
  LOAN_REPAID_REPUTATION_BONUS,
  MAX_ACTIVE_LOANS_AS_BORROWER,
  formatAkce,
  formatRate,
  loanTerms,
  type LoanDetailDto,
  type LoanDto,
  type LoanEventDto,
  type LoanOfferDto,
  type LoanPartyDto,
  type LoanRequestDto,
  type LoanRequestInput,
  type MyLoansDto,
} from '@hanedan/shared'
import { PrismaService, type Tx } from '../core/prisma.service.js'
import { RedisService } from '../core/redis.service.js'
import { AuditService } from '../core/audit.service.js'
import { ENV, type Env } from '../config/env.js'
import { AppException, Errors } from '../common/app-exception.js'
import { isUniqueViolation } from '../common/db-errors.js'
import { usernameKey } from '../common/turkish.js'
import type { ClientInfo } from '../common/request.js'
import { LedgerService } from '../economy/ledger.service.js'
import { NotificationsService } from '../notifications/notifications.service.js'
import { WorldService } from '../world/world.service.js'
import { SeasonsService } from '../seasons/seasons.service.js'
import { PlayersService } from '../players/players.service.js'
import type { Loan, LoanOffer, PlayerProfile } from '../generated/prisma/client.js'

const PERIOD_MS = LOAN_INSTALLMENT_HOURS * 3_600_000
const conflict = Errors.conflict
const unprocessable = (code: string, message: string) => new AppException(HttpStatus.UNPROCESSABLE_ENTITY, code, message)
const min = (a: bigint, b: bigint) => (a < b ? a : b)

/**
 * OYUNCULAR ARASI KREDİ — kredi talebi, teklif, kabul (anapara aktarımı), otomatik taksit tahsilatı, erken ödeme,
 * borç silme, temerrüt. Krediyi yalnızca gerçek oyuncular kendi paralarından verir; sistem para yaratmaz.
 * Taksit tahsilatı önce borçlunun ana hesabından, yetmezse birikim hesabından yapılır (borç saklanamaz).
 * Temerrüt: art arda LOAN_DEFAULT_AFTER_MISSES taksit tam ödenemezse itibar düşer ve dünya gündemine yazılır;
 * kalan borç, borçlunun hesabına para girdikçe tahsil edilmeye devam eder.
 */
@Injectable()
export class LoansService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('Krediler')
  private timer: NodeJS.Timeout | null = null

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly ledger: LedgerService,
    private readonly notifications: NotificationsService,
    private readonly world: WorldService,
    private readonly seasons: SeasonsService,
    private readonly players: PlayersService,
    private readonly audit: AuditService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  onModuleInit() {
    if (this.env.NODE_ENV === 'test') return
    this.timer = setInterval(() => void this.tick(), 60_000)
    this.timer.unref()
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer)
  }

  private async tick() {
    const lock = await this.redis.set('hanedan:lock:loans', '1', 'PX', 55_000, 'NX').catch(() => null)
    if (lock !== 'OK') return
    try {
      const n = await this.runDue()
      if (n) this.log.log(`${n} kredi dönemi işlendi`)
    } catch (e) {
      this.log.error(`Kredi tahsilat hatası: ${(e as Error).message}`)
    }
  }

  // ---------------------------------------------------------------------------
  // Yardımcılar
  // ---------------------------------------------------------------------------

  private async lockPlayers(tx: Tx, ...ids: string[]) {
    for (const id of [...new Set(ids)].sort()) await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'hanedan:player:' + id}))`
  }

  private async lockLoan(tx: Tx, id: string) {
    await tx.$queryRaw`SELECT id FROM loans WHERE id = ${id}::uuid FOR UPDATE`
    return tx.loan.findUnique({ where: { id } })
  }

  private async accounts(tx: Tx, profileId: string) {
    const rows = await tx.$queryRaw<Array<{ id: string; kind: string; balance: bigint }>>`
      SELECT id, kind::text, balance FROM accounts WHERE player_id = ${profileId}::uuid AND kind IN ('MAIN', 'SAVINGS') ORDER BY id FOR UPDATE`
    return { main: rows.find((r) => r.kind === 'MAIN')!, savings: rows.find((r) => r.kind === 'SAVINGS') ?? null }
  }

  private event(tx: Tx, loanId: string, kind: LoanEventDto['kind'], text: string, amount: bigint | null = null) {
    return tx.loanEvent.create({ data: { loanId, kind, text: text.slice(0, 280), amount } })
  }

  private async notify(tx: Tx, profileId: string, kind: string, title: string, body: string, data: Record<string, unknown>) {
    const p = await tx.playerProfile.findUnique({ where: { id: profileId }, select: { userId: true } })
    if (p) await this.notifications.notify({ userId: p.userId, kind, title, body, data }, tx)
  }

  private party(p: Pick<PlayerProfile, 'id' | 'username' | 'avatar' | 'reputation'>): LoanPartyDto {
    return { id: p.id, username: p.username, avatar: p.avatar, reputation: p.reputation }
  }

  /**
   * Borçludan alacaklıya tahsilat: önce ana hesap, sonra birikim. En fazla `want` kadar, eldeki kadar alınır.
   * Defter anahtarı ödeme öncesi geri ödenen toplamı içerir: aynı tahsilat iki kez işlenemez.
   */
  private async collect(tx: Tx, loan: Loan, want: bigint, description: string) {
    if (want <= 0n) return 0n
    const b = await this.accounts(tx, loan.borrowerId)
    const lender = await this.accounts(tx, loan.lenderId)
    const fromMain = min(want, b.main.balance)
    const fromSavings = b.savings ? min(want - fromMain, b.savings.balance) : 0n
    const pay = fromMain + fromSavings
    if (pay <= 0n) return 0n
    const lines = [{ accountId: lender.main.id, amount: pay }]
    if (fromMain > 0n) lines.push({ accountId: b.main.id, amount: -fromMain })
    if (fromSavings > 0n) lines.push({ accountId: b.savings!.id, amount: -fromSavings })
    await this.ledger.post(tx, { type: 'LOAN_REPAYMENT', idempotencyKey: `loan:${loan.id}:${loan.repaid}`, description, lines })
    return pay
  }

  private overdueOf(l: Pick<Loan, 'installment' | 'installmentsDue' | 'totalDue' | 'repaid'>) {
    const o = min(l.installment * BigInt(l.installmentsDue), l.totalDue) - l.repaid
    return o > 0n ? o : 0n
  }

  // ---------------------------------------------------------------------------
  // Kredi talepleri
  // ---------------------------------------------------------------------------

  async createRequest(userId: string, input: LoanRequestInput, client: ClientInfo) {
    const p = await this.players.requireProfile(userId)
    try {
      const r = await this.prisma.loanRequest.create({ data: { borrowerId: p.id, amount: BigInt(input.amount), maxRateBps: input.maxRateBps, termDays: input.termDays, purpose: input.purpose } })
      await this.audit.write({ actorUserId: userId, action: 'loan.request_create', targetType: 'loan_request', targetId: r.id, client, meta: { amount: input.amount } })
      return (await this.requestDtos([r.id]))[0]!
    } catch (e) {
      if (isUniqueViolation(e)) throw conflict('REQUEST_EXISTS', 'Zaten açık bir kredi talebiniz var. Yenisini açmak için önce onu iptal edin.')
      throw e
    }
  }

  async cancelRequest(userId: string, requestId: string) {
    const p = await this.players.requireProfile(userId)
    await this.prisma.$transaction(async (tx) => {
      const r = await tx.loanRequest.updateMany({ where: { id: requestId, borrowerId: p.id, status: 'OPEN' }, data: { status: 'CANCELLED', closedAt: new Date() } })
      if (!r.count) throw Errors.notFound('Açık kredi talebi bulunamadı.')
      await tx.loanOffer.updateMany({ where: { requestId, status: 'PENDING' }, data: { status: 'EXPIRED', decidedAt: new Date() } })
    })
  }

  private async requestDtos(ids: string[]): Promise<LoanRequestDto[]> {
    const rows = await this.prisma.loanRequest.findMany({ where: { id: { in: ids } }, include: { borrower: true, _count: { select: { offers: { where: { status: 'PENDING' } } } } } })
    const borrowerIds = [...new Set(rows.map((r) => r.borrowerId))]
    const stats = borrowerIds.length
      ? await this.prisma.loan.groupBy({ by: ['borrowerId', 'status'], where: { borrowerId: { in: borrowerIds } }, _count: true })
      : []
    const count = (id: string, s: string[]) => stats.filter((x) => x.borrowerId === id && s.includes(x.status)).reduce((a, x) => a + x._count, 0)
    const byId = new Map(rows.map((r) => [r.id, r]))
    return ids
      .map((id) => byId.get(id))
      .filter((r): r is NonNullable<typeof r> => !!r)
      .map((r) => ({
        id: r.id,
        borrower: { ...this.party(r.borrower), activeLoans: count(r.borrowerId, ['ACTIVE', 'DEFAULTED']), defaults: count(r.borrowerId, ['DEFAULTED']) },
        amount: r.amount.toString(),
        maxRateBps: r.maxRateBps,
        termDays: r.termDays,
        purpose: r.purpose,
        status: r.status,
        createdAt: r.createdAt.toISOString(),
        offers: r._count.offers,
      }))
  }

  async listRequests(q: { limit: number; offset: number }) {
    const rows = await this.prisma.loanRequest.findMany({ where: { status: 'OPEN' }, orderBy: { createdAt: 'desc' }, skip: q.offset, take: q.limit, select: { id: true } })
    return this.requestDtos(rows.map((r) => r.id))
  }

  // ---------------------------------------------------------------------------
  // Teklifler
  // ---------------------------------------------------------------------------

  private async offerDtos(rows: Array<LoanOffer & { lender: PlayerProfile; borrower: PlayerProfile }>): Promise<LoanOfferDto[]> {
    return rows.map((o) => {
      const t = loanTerms(Number(o.principal), o.rateBps, o.termDays)
      return {
        id: o.id,
        lender: this.party(o.lender),
        borrower: this.party(o.borrower),
        requestId: o.requestId,
        principal: o.principal.toString(),
        rateBps: o.rateBps,
        termDays: o.termDays,
        totalDue: t.totalDue.toString(),
        installment: t.installment.toString(),
        note: o.note,
        status: o.status,
        expiresAt: o.expiresAt.toISOString(),
        createdAt: o.createdAt.toISOString(),
      }
    })
  }

  async makeOffer(userId: string, input: { borrower?: string; requestId?: string; principal: number; rateBps: number; termDays: number; note: string }, client: ClientInfo) {
    const lender = await this.players.requireProfile(userId)
    const id = await this.prisma.$transaction(async (tx) => {
      let borrowerId: string
      if (input.requestId) {
        const r = await tx.loanRequest.findUnique({ where: { id: input.requestId } })
        if (!r || r.status !== 'OPEN') throw conflict('REQUEST_CLOSED', 'Bu kredi talebi artık açık değil.')
        borrowerId = r.borrowerId
      } else {
        const b = await tx.playerProfile.findUnique({ where: { usernameKey: usernameKey(input.borrower!) } })
        if (!b) throw Errors.notFound('Bu adda bir vatandaş yok.')
        borrowerId = b.id
      }
      if (borrowerId === lender.id) throw Errors.badRequest('SELF_LOAN', 'Kendinize kredi veremezsiniz.')
      // Merkez Bankası faiz politikası: azami toplam faiz
      const { maxLoanRateBps } = await tx.taxPolicy.findUniqueOrThrow({ where: { id: 1 }, select: { maxLoanRateBps: true } })
      if (input.rateBps > maxLoanRateBps) throw unprocessable('RATE_CAP', `Merkez Bankası azami toplam faizi ${formatRate(maxLoanRateBps)} olarak belirledi.`)
      const main = await tx.account.findUniqueOrThrow({ where: { playerId_kind: { playerId: lender.id, kind: 'MAIN' } } })
      if (main.balance < BigInt(input.principal)) throw unprocessable('INSUFFICIENT_FUNDS', 'Teklif ettiğiniz anapara ana hesabınızda bulunmalı.')
      try {
        const o = await tx.loanOffer.create({
          data: {
            lenderId: lender.id,
            borrowerId,
            requestId: input.requestId ?? null,
            principal: BigInt(input.principal),
            rateBps: input.rateBps,
            termDays: input.termDays,
            note: input.note,
            expiresAt: new Date(Date.now() + LOAN_OFFER_TTL_DAYS * 86_400_000),
          },
        })
        const t = loanTerms(input.principal, input.rateBps, input.termDays)
        await this.notify(tx, borrowerId, 'loan.offer', `${lender.username} sana kredi teklif etti`, `${formatAkce(input.principal)} anapara, toplam faiz ${formatRate(input.rateBps)}, ${input.termDays} gün vade. Toplam geri ödeme ${formatAkce(t.totalDue)} (günlük ${formatAkce(t.installment)}).`, { offerId: o.id })
        await this.audit.write({ actorUserId: userId, action: 'loan.offer', targetType: 'loan_offer', targetId: o.id, client, meta: { borrowerId, principal: input.principal, rateBps: input.rateBps } }, tx)
        return o.id
      } catch (e) {
        if (isUniqueViolation(e)) throw conflict('OFFER_EXISTS', 'Bu oyuncuya zaten yanıt bekleyen bir teklifiniz var.')
        throw e
      }
    })
    const o = await this.prisma.loanOffer.findUniqueOrThrow({ where: { id }, include: { lender: true, borrower: true } })
    return (await this.offerDtos([o]))[0]!
  }

  async withdrawOffer(userId: string, offerId: string) {
    const p = await this.players.requireProfile(userId)
    const r = await this.prisma.loanOffer.updateMany({ where: { id: offerId, lenderId: p.id, status: 'PENDING' }, data: { status: 'WITHDRAWN', decidedAt: new Date() } })
    if (!r.count) throw Errors.notFound('Yanıt bekleyen teklif bulunamadı.')
  }

  async declineOffer(userId: string, offerId: string) {
    const p = await this.players.requireProfile(userId)
    await this.prisma.$transaction(async (tx) => {
      const o = await tx.loanOffer.findFirst({ where: { id: offerId, borrowerId: p.id, status: 'PENDING' } })
      if (!o) throw Errors.notFound('Yanıt bekleyen teklif bulunamadı.')
      await tx.loanOffer.update({ where: { id: o.id }, data: { status: 'DECLINED', decidedAt: new Date() } })
      await this.notify(tx, o.lenderId, 'loan.offer_declined', 'Kredi teklifin reddedildi', `${p.username}, ${formatAkce(o.principal)} kredi teklifini kabul etmedi.`, { offerId: o.id })
    })
  }

  /** Borçlu teklifi kabul eder: anapara alacaklıdan borçluya geçer, kredi sözleşmesi başlar. */
  async acceptOffer(userId: string, offerId: string, client: ClientInfo) {
    const borrower = await this.players.requireProfile(userId)
    const loanId = await this.prisma.$transaction(async (tx) => {
      const pre = await tx.loanOffer.findFirst({ where: { id: offerId, borrowerId: borrower.id } })
      if (!pre) throw Errors.notFound('Teklif bulunamadı.')
      await this.lockPlayers(tx, pre.lenderId, borrower.id)
      await tx.$queryRaw`SELECT id FROM loan_offers WHERE id = ${offerId}::uuid FOR UPDATE`
      const o = (await tx.loanOffer.findUnique({ where: { id: offerId }, include: { lender: true } }))!
      if (o.status !== 'PENDING') throw conflict('OFFER_CLOSED', 'Bu teklif artık geçerli değil.')
      if (o.expiresAt <= new Date()) {
        await tx.loanOffer.update({ where: { id: o.id }, data: { status: 'EXPIRED' } })
        throw conflict('OFFER_EXPIRED', 'Bu teklifin süresi dolmuş.')
      }
      const active = await tx.loan.count({ where: { borrowerId: borrower.id, status: { in: ['ACTIVE', 'DEFAULTED'] } } })
      if (active >= MAX_ACTIVE_LOANS_AS_BORROWER) throw conflict('TOO_MANY_LOANS', `Aynı anda en fazla ${MAX_ACTIVE_LOANS_AS_BORROWER} açık krediniz olabilir.`)
      const lenderAcc = await this.accounts(tx, o.lenderId)
      if (lenderAcc.main.balance < o.principal) throw unprocessable('LENDER_INSUFFICIENT_FUNDS', 'Alacaklının hesabında artık bu kadar para yok; teklif kullanılamıyor.')
      const borrowerAcc = await this.accounts(tx, borrower.id)
      const t = loanTerms(Number(o.principal), o.rateBps, o.termDays)
      const now = new Date()
      const loan = await tx.loan.create({
        data: {
          offerId: o.id,
          lenderId: o.lenderId,
          borrowerId: borrower.id,
          principal: o.principal,
          rateBps: o.rateBps,
          termDays: o.termDays,
          totalDue: t.totalDue,
          installment: t.installment,
          nextDueAt: new Date(now.getTime() + PERIOD_MS),
          startedAt: now,
        },
      })
      await this.ledger.post(tx, {
        type: 'LOAN_DISBURSEMENT',
        idempotencyKey: `loan-disbursement:${loan.id}`,
        description: `Kredi: ${o.lender.username} → ${borrower.username} (${o.termDays} gün, faiz ${formatRate(o.rateBps)})`,
        initiatedByUserId: userId,
        lines: [
          { accountId: lenderAcc.main.id, amount: -o.principal },
          { accountId: borrowerAcc.main.id, amount: o.principal },
        ],
      })
      await tx.loanOffer.update({ where: { id: o.id }, data: { status: 'ACCEPTED', decidedAt: now } })
      if (o.requestId) {
        await tx.loanRequest.update({ where: { id: o.requestId }, data: { status: 'FUNDED', closedAt: now } })
        await tx.loanOffer.updateMany({ where: { requestId: o.requestId, status: 'PENDING' }, data: { status: 'EXPIRED', decidedAt: now } })
      }
      await this.event(tx, loan.id, 'DISBURSED', `${formatAkce(o.principal)} anapara ${borrower.username} hesabına aktarıldı. Toplam geri ödeme ${formatAkce(t.totalDue)}, günlük taksit ${formatAkce(t.installment)}.`, o.principal)
      await this.notify(tx, o.lenderId, 'loan.accepted', `${borrower.username} kredi teklifini kabul etti`, `${formatAkce(o.principal)} hesabından aktarıldı. Taksitler her gün otomatik tahsil edilip hesabına geçecek.`, { loanId: loan.id })
      await this.audit.write({ actorUserId: userId, action: 'loan.accept', targetType: 'loan', targetId: loan.id, client, meta: { lenderId: o.lenderId, principal: o.principal.toString() } }, tx)
      return loan.id
    })
    return this.detail(userId, loanId)
  }

  // ---------------------------------------------------------------------------
  // Geri ödeme, borç silme
  // ---------------------------------------------------------------------------

  /** Borçlunun kendi isteğiyle (erken/ek) ödemesi: yalnızca ana hesaptan, kalan borcu aşamaz. */
  async repay(userId: string, loanId: string, amount: number, idempotencyKey: string, client: ClientInfo) {
    const p = await this.players.requireProfile(userId)
    await this.prisma.$transaction(async (tx) => {
      const pre = await tx.loan.findFirst({ where: { id: loanId, borrowerId: p.id } })
      if (!pre) throw Errors.notFound('Kredi bulunamadı.')
      await this.lockPlayers(tx, pre.lenderId, p.id)
      const l = (await this.lockLoan(tx, loanId))!
      if (l.status !== 'ACTIVE' && l.status !== 'DEFAULTED') throw conflict('LOAN_CLOSED', 'Bu kredi kapanmış.')
      const remaining = l.totalDue - l.repaid
      const pay = BigInt(amount)
      if (pay > remaining) throw Errors.badRequest('OVERPAY', `Kalan borç ${formatAkce(remaining)}; daha fazlası ödenemez.`, { amount: 'Kalan borcu aşıyor' })
      const b = await this.accounts(tx, p.id)
      const lender = await this.accounts(tx, l.lenderId)
      const r = await this.ledger.post(tx, {
        type: 'LOAN_REPAYMENT',
        idempotencyKey: `loan-prepay:${l.id}:${idempotencyKey}`,
        description: `Kredi geri ödemesi (erken) — ${p.username}`,
        initiatedByUserId: userId,
        lines: [
          { accountId: b.main.id, amount: -pay },
          { accountId: lender.main.id, amount: pay },
        ],
      })
      if (r.replayed) return
      await this.applyPayment(tx, l, pay, 'PREPAID', `${p.username} ${formatAkce(pay)} erken ödeme yaptı.`)
      await this.notify(tx, l.lenderId, 'loan.prepaid', `${p.username} krediye ödeme yaptı`, `${formatAkce(pay)} hesabına geçti.`, { loanId: l.id })
      await this.audit.write({ actorUserId: userId, action: 'loan.prepay', targetType: 'loan', targetId: l.id, client, meta: { amount: pay.toString() } }, tx)
    })
    return this.detail(userId, loanId)
  }

  /** Ödemeyi krediye işler: kapanma, gecikme sıfırlama. */
  private async applyPayment(tx: Tx, l: Loan, pay: bigint, kind: LoanEventDto['kind'], text: string) {
    const repaid = l.repaid + pay
    const done = repaid >= l.totalDue
    const updated = await tx.loan.update({
      where: { id: l.id },
      data: {
        repaid,
        ...(done ? { status: 'REPAID', closedAt: new Date() } : {}),
        ...(this.overdueOf({ ...l, repaid }) === 0n ? { missedPayments: 0 } : {}),
      },
    })
    await this.event(tx, l.id, kind, text, pay)
    if (done) await this.onRepaid(tx, updated, l.status === 'DEFAULTED')
    return updated
  }

  private async onRepaid(tx: Tx, l: Loan, wasDefaulted: boolean) {
    await this.event(tx, l.id, 'REPAID', wasDefaulted ? 'Temerrüdeki borç tamamen tahsil edildi; kredi kapandı.' : 'Kredi tamamen geri ödendi.')
    if (!wasDefaulted) await tx.playerProfile.update({ where: { id: l.borrowerId }, data: { reputation: { increment: LOAN_REPAID_REPUTATION_BONUS } } })
    const borrower = await tx.playerProfile.findUniqueOrThrow({ where: { id: l.borrowerId }, select: { username: true } })
    await this.notify(tx, l.lenderId, 'loan.repaid', 'Kredi kapandı', `${borrower.username} borcunu tamamen ödedi (toplam ${formatAkce(l.totalDue)}).`, { loanId: l.id })
    await this.notify(tx, l.borrowerId, 'loan.repaid', 'Kredin kapandı', wasDefaulted ? 'Borcun tamamen tahsil edildi.' : `Borcunu tamamen ödedin. İtibarın ${LOAN_REPAID_REPUTATION_BONUS} puan arttı.`, { loanId: l.id })
  }

  async forgive(userId: string, loanId: string, client: ClientInfo) {
    const p = await this.players.requireProfile(userId)
    await this.prisma.$transaction(async (tx) => {
      const l = await this.lockLoan(tx, loanId)
      if (!l || l.lenderId !== p.id) throw Errors.notFound('Kredi bulunamadı.')
      if (l.status !== 'ACTIVE' && l.status !== 'DEFAULTED') throw conflict('LOAN_CLOSED', 'Bu kredi kapanmış.')
      const remaining = l.totalDue - l.repaid
      await tx.loan.update({ where: { id: l.id }, data: { status: 'FORGIVEN', closedAt: new Date() } })
      await this.event(tx, l.id, 'FORGIVEN', `${p.username} kalan ${formatAkce(remaining)} borcu sildi.`, remaining)
      await this.notify(tx, l.borrowerId, 'loan.forgiven', `${p.username} borcunu sildi`, `Kalan ${formatAkce(remaining)} borcun silindi; artık ödeme alınmayacak.`, { loanId: l.id })
      await this.audit.write({ actorUserId: userId, action: 'loan.forgive', targetType: 'loan', targetId: l.id, client, meta: { remaining: remaining.toString() } }, tx)
    })
    return this.detail(userId, loanId)
  }

  // ---------------------------------------------------------------------------
  // Zamanlanmış tahsilat
  // ---------------------------------------------------------------------------

  async runDue(now = new Date()) {
    let processed = 0
    for (;;) {
      const due = await this.prisma.loan.findMany({ where: { status: { in: ['ACTIVE', 'DEFAULTED'] }, nextDueAt: { lte: now } }, orderBy: { nextDueAt: 'asc' }, take: 100, select: { id: true } })
      if (!due.length) break
      for (const { id } of due) processed += await this.prisma.$transaction((tx) => this.processLoan(tx, id, now))
      if (due.length < 100) break
    }
    return processed
  }

  private async processLoan(tx: Tx, id: string, now: Date) {
    const pre = await tx.loan.findUnique({ where: { id }, select: { lenderId: true, borrowerId: true } })
    if (!pre) return 0
    await this.lockPlayers(tx, pre.lenderId, pre.borrowerId)
    let l = await this.lockLoan(tx, id)
    let n = 0
    while (l && (l.status === 'ACTIVE' || l.status === 'DEFAULTED') && l.nextDueAt <= now && n < 60) {
      l = await this.period(tx, l)
      n++
    }
    return n
  }

  private async period(tx: Tx, l: Loan): Promise<Loan> {
    const nextDueAt = new Date(l.nextDueAt.getTime() + PERIOD_MS)
    if (l.status === 'DEFAULTED') {
      const pay = await this.collect(tx, l, l.totalDue - l.repaid, 'Temerrüdeki kredi tahsilatı')
      const moved = await tx.loan.update({ where: { id: l.id }, data: { nextDueAt } })
      return pay > 0n ? this.applyPayment(tx, moved, pay, 'PARTIAL', `Temerrüdeki borçtan ${formatAkce(pay)} tahsil edildi.`) : moved
    }

    const installmentsDue = Math.min(l.termDays, l.installmentsDue + 1)
    const step = await tx.loan.update({ where: { id: l.id }, data: { installmentsDue, nextDueAt } })
    const due = this.overdueOf(step)
    if (due === 0n) return step
    const pay = await this.collect(tx, step, due, `Kredi taksiti (${installmentsDue}/${l.termDays})`)
    let updated = pay > 0n ? await this.applyPayment(tx, step, pay, pay < due ? 'PARTIAL' : 'PAID', pay < due ? `Taksitin ${formatAkce(pay)} kadarı tahsil edildi; ${formatAkce(due - pay)} gecikmede.` : `${installmentsDue}. taksit tahsil edildi: ${formatAkce(pay)}.`) : step
    if (updated.status !== 'ACTIVE' || pay >= due) return updated

    const missed = updated.missedPayments + 1
    updated = await tx.loan.update({ where: { id: l.id }, data: { missedPayments: missed } })
    const [borrower, lender] = await Promise.all([
      tx.playerProfile.findUniqueOrThrow({ where: { id: l.borrowerId } }),
      tx.playerProfile.findUniqueOrThrow({ where: { id: l.lenderId }, select: { username: true } }),
    ])
    if (pay === 0n) await this.event(tx, l.id, 'MISSED', `${installmentsDue}. taksit ödenemedi (borçlunun hesabında para yok). Gecikmedeki tutar ${formatAkce(due)}.`)
    if (missed >= LOAN_DEFAULT_AFTER_MISSES) {
      updated = await tx.loan.update({ where: { id: l.id }, data: { status: 'DEFAULTED' } })
      await tx.playerProfile.update({ where: { id: l.borrowerId }, data: { reputation: { decrement: LOAN_DEFAULT_REPUTATION_PENALTY } } })
      await this.event(tx, l.id, 'DEFAULTED', `Art arda ${LOAN_DEFAULT_AFTER_MISSES} taksit ödenemedi; kredi temerrüde düştü. Borçlunun itibarı ${LOAN_DEFAULT_REPUTATION_PENALTY} puan düştü.`)
      const season = await this.seasons.current()
      await this.world.record({ kind: 'loan.defaulted', title: `${borrower.username} borcunu ödeyemedi`, body: `${lender.username} adlı oyuncudan aldığı kredi temerrüde düştü.`, actorProfileId: borrower.id, seasonId: season.id, isPublic: true }, tx)
      await this.notify(tx, l.borrowerId, 'loan.defaulted', 'Kredin temerrüde düştü', `İtibarın ${LOAN_DEFAULT_REPUTATION_PENALTY} puan düştü. Kalan borç, hesabına para girdikçe tahsil edilmeye devam edecek.`, { loanId: l.id })
      await this.notify(tx, l.lenderId, 'loan.defaulted', `${borrower.username} krediyi ödeyemedi`, 'Kredi temerrüde düştü. Kalan alacağın, borçlunun hesabına para girdikçe tahsil edilecek.', { loanId: l.id })
    } else {
      await this.notify(tx, l.borrowerId, 'loan.missed', 'Kredi taksitin ödenemedi', `Gecikmedeki tutar ${formatAkce(due - pay)}. Art arda ${LOAN_DEFAULT_AFTER_MISSES} taksit ödenmezse kredi temerrüde düşer.`, { loanId: l.id })
      await this.notify(tx, l.lenderId, 'loan.missed', `${borrower.username} taksiti ödeyemedi`, `Gecikmedeki tutar ${formatAkce(due - pay)}.`, { loanId: l.id })
    }
    return updated
  }

  // ---------------------------------------------------------------------------
  // Okuma
  // ---------------------------------------------------------------------------

  private loanDto(l: Loan & { lender: PlayerProfile; borrower: PlayerProfile }, viewerId: string): LoanDto {
    return {
      id: l.id,
      lender: this.party(l.lender),
      borrower: this.party(l.borrower),
      principal: l.principal.toString(),
      rateBps: l.rateBps,
      termDays: l.termDays,
      totalDue: l.totalDue.toString(),
      installment: l.installment.toString(),
      repaid: l.repaid.toString(),
      remaining: (l.totalDue - l.repaid).toString(),
      overdue: this.overdueOf(l).toString(),
      missedPayments: l.missedPayments,
      installmentsDue: l.installmentsDue,
      status: l.status,
      nextDueAt: l.status === 'ACTIVE' || l.status === 'DEFAULTED' ? l.nextDueAt.toISOString() : null,
      startedAt: l.startedAt.toISOString(),
      closedAt: l.closedAt?.toISOString() ?? null,
      role: l.borrowerId === viewerId ? 'BORROWER' : 'LENDER',
    }
  }

  async mine(userId: string): Promise<MyLoansDto> {
    const p = await this.players.requireProfile(userId)
    await this.prisma.loanOffer.updateMany({ where: { status: 'PENDING', expiresAt: { lte: new Date() } }, data: { status: 'EXPIRED' } })
    const inc = { lender: true, borrower: true } as const
    const [borrowed, lent, incoming, outgoing, req] = await Promise.all([
      this.prisma.loan.findMany({ where: { borrowerId: p.id }, include: inc, orderBy: { startedAt: 'desc' }, take: 30 }),
      this.prisma.loan.findMany({ where: { lenderId: p.id }, include: inc, orderBy: { startedAt: 'desc' }, take: 30 }),
      this.prisma.loanOffer.findMany({ where: { borrowerId: p.id, status: 'PENDING' }, include: inc, orderBy: { createdAt: 'desc' } }),
      this.prisma.loanOffer.findMany({ where: { lenderId: p.id, status: 'PENDING' }, include: inc, orderBy: { createdAt: 'desc' } }),
      this.prisma.loanRequest.findFirst({ where: { borrowerId: p.id, status: 'OPEN' }, select: { id: true } }),
    ])
    return {
      borrowed: borrowed.map((l) => this.loanDto(l, p.id)),
      lent: lent.map((l) => this.loanDto(l, p.id)),
      incomingOffers: await this.offerDtos(incoming),
      outgoingOffers: await this.offerDtos(outgoing),
      myRequest: req ? ((await this.requestDtos([req.id]))[0] ?? null) : null,
    }
  }

  async detail(userId: string, loanId: string): Promise<LoanDetailDto> {
    const p = await this.players.requireProfile(userId)
    const l = await this.prisma.loan.findUnique({ where: { id: loanId }, include: { lender: true, borrower: true, events: { orderBy: { id: 'desc' }, take: 50 } } })
    if (!l || (l.lenderId !== p.id && l.borrowerId !== p.id)) throw Errors.notFound('Kredi bulunamadı.')
    return {
      ...this.loanDto(l, p.id),
      events: l.events.map((e) => ({ id: e.id.toString(), kind: e.kind as LoanEventDto['kind'], text: e.text, amount: e.amount?.toString() ?? null, createdAt: e.createdAt.toISOString() })),
    }
  }
}
