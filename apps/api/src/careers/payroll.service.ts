import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common'
import { CONTRACT_END_INFO, MAX_MISSED_PAYMENTS, SALARY_PERIOD_HOURS, formatAkce, type ContractEndReason } from '@hanedan/shared'
import { PrismaService, type Tx } from '../core/prisma.service.js'
import { RedisService } from '../core/redis.service.js'
import { ENV, type Env } from '../config/env.js'
import { LedgerService } from '../economy/ledger.service.js'
import { TaxService } from '../economy/tax.service.js'
import { NotificationsService } from '../notifications/notifications.service.js'
import type { EmploymentContract } from '../generated/prisma/client.js'

export const PERIOD_MS = SALARY_PERIOD_HOURS * 3_600_000

type Contract = EmploymentContract

/**
 * MAAŞ BORDROSU — sunucu tarafında, zamanlanmış olarak çalışır.
 *  - Her etkin sözleşmenin maaşı dönem sonunda (24 saat) işverenin hesabından çalışanın hesabına ödenir.
 *  - İşverenin bakiyesi yetmezse ödeme yapılmaz, borç (owed) birikir; art arda MAX_MISSED_PAYMENTS dönem
 *    ödenemezse sözleşme kendiliğinden sona erer. Para hiçbir koşulda yaratılmaz.
 *  - Sözleşme dönem ortasında biterse (istifa, çıkarma, dağılma) geçen sürenin maaşı orantılı ödenir.
 *  - Her dönem ödemesinin defter anahtarı tekildir (salary:<sözleşme>:<dönem>): aynı dönem iki kez ödenemez.
 *  - Birden fazla sunucu çalışırsa Redis kilidi sayesinde bordroyu aynı anda yalnızca biri işler.
 */
@Injectable()
export class PayrollService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('Bordro')
  private timer: NodeJS.Timeout | null = null

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly ledger: LedgerService,
    private readonly notifications: NotificationsService,
    private readonly tax: TaxService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  onModuleInit() {
    // Testlerde bordro elle tetiklenir (zamanlayıcı kapalı); diğer ortamlarda dakikada bir çalışır
    if (this.env.NODE_ENV === 'test') return
    this.timer = setInterval(() => void this.tick(), 60_000)
    this.timer.unref()
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer)
  }

  private async tick() {
    const lock = await this.redis.set('hanedan:lock:payroll', '1', 'PX', 55_000, 'NX').catch(() => null)
    if (lock !== 'OK') return
    try {
      const n = await this.runDue()
      if (n) this.log.log(`${n} maaş dönemi işlendi`)
    } catch (e) {
      this.log.error(`Bordro hatası: ${(e as Error).message}`)
    }
  }

  /** Vadesi gelmiş tüm dönemleri işler; işlenen dönem sayısını döndürür. */
  async runDue(now = new Date()) {
    let processed = 0
    for (;;) {
      const due = await this.prisma.employmentContract.findMany({
        where: { status: 'ACTIVE', nextPayAt: { lte: now } },
        orderBy: { nextPayAt: 'asc' },
        take: 100,
        select: { id: true },
      })
      if (!due.length) break
      for (const { id } of due) {
        processed += await this.prisma.$transaction((tx) => this.processContract(tx, id, now))
      }
      if (due.length < 100) break
    }
    processed += await this.collectArrears()
    return processed
  }

  /**
   * Sona ermiş sözleşmelerden kalan maaş alacakları: işverenin bakiyesi oldukça (kısmen de olsa) tahsil edilir.
   * Defter anahtarı kalan borcu içerir; borç her ödemede azaldığı için aynı tahsilat iki kez yapılamaz.
   */
  async collectArrears() {
    const rows = await this.prisma.employmentContract.findMany({ where: { status: 'ENDED', owed: { gt: 0n } }, orderBy: { endedAt: 'asc' }, take: 100, select: { id: true } })
    let n = 0
    for (const { id } of rows) n += await this.prisma.$transaction((tx) => this.collectArrearsFor(tx, id))
    return n
  }

  /** Tek sözleşmenin kalan maaş alacağını işverenin bakiyesi ölçüsünde öder. Ödeme yapıldıysa 1. */
  private async collectArrearsFor(tx: Tx, id: string) {
    const c = await this.lockContract(tx, id)
    if (!c || c.status !== 'ENDED' || c.owed <= 0n) return 0
    const from = await this.employerAccountId(tx, c)
    const balance = await this.lockedBalance(tx, from)
    const pay = balance < c.owed ? balance : c.owed
    if (pay <= 0n) return 0
    const to = await this.employeeAccountId(tx, c.employeeId)
    const { lines } = await this.tax.incomeLines(tx, from, to, pay)
    await this.ledger.post(tx, { type: 'SALARY', idempotencyKey: `salary-arrears:${c.id}:${c.owed}`, description: `Ödenmemiş maaş tahsilatı — ${c.title}`, lines })
    const owed = c.owed - pay
    await tx.employmentContract.update({ where: { id: c.id }, data: { owed, totalPaid: c.totalPaid + pay } })
    await this.event(tx, c.id, 'PAID', `Ödenmemiş maaştan ${formatAkce(pay)} tahsil edildi.${owed > 0n ? ` Kalan alacak ${formatAkce(owed)}.` : ' Alacak kapandı.'}`, { amount: pay.toString() })
    await this.notifyEmployee(tx, c, { kind: 'career.arrears_paid', title: 'Ödenmemiş maaşın tahsil edildi', body: `${formatAkce(pay)} hesabına geçti (vergi öncesi).${owed > 0n ? ` Kalan alacağın ${formatAkce(owed)}.` : ''}` })
    return 1
  }

  /** Şirket tasfiyesinde: çalışanların kalan maaş alacakları, ortaklara dağıtımdan önce kasadan ödenir. */
  async settleArrearsForCompany(tx: Tx, companyId: string) {
    const rows = await tx.employmentContract.findMany({ where: { employerCompanyId: companyId, status: 'ENDED', owed: { gt: 0n } }, orderBy: { endedAt: 'asc' }, select: { id: true } })
    for (const { id } of rows) await this.collectArrearsFor(tx, id)
  }

  private async lockContract(tx: Tx, id: string) {
    await tx.$queryRaw`SELECT id FROM employment_contracts WHERE id = ${id}::uuid FOR UPDATE`
    return tx.employmentContract.findUnique({ where: { id } })
  }

  /** Bir sözleşmenin vadesi gelmiş dönemlerini (kesinti sonrası birikenler dahil) sırayla işler. */
  private async processContract(tx: Tx, id: string, now: Date) {
    let c = await this.lockContract(tx, id)
    let n = 0
    while (c && c.status === 'ACTIVE' && c.nextPayAt <= now && n < 60) {
      c = await this.payPeriod(tx, c)
      n++
    }
    return n
  }

  async employerAccountId(tx: Tx, c: Pick<Contract, 'employerType' | 'employerPlayerId' | 'employerDynastyId' | 'employerCompanyId'>) {
    const a =
      c.employerType === 'PLAYER'
        ? await tx.account.findUnique({ where: { playerId_kind: { playerId: c.employerPlayerId!, kind: 'MAIN' } }, select: { id: true } })
        : c.employerType === 'DYNASTY'
          ? await tx.account.findUnique({ where: { dynastyId_kind: { dynastyId: c.employerDynastyId!, kind: 'MAIN' } }, select: { id: true } })
          : await tx.account.findUnique({ where: { companyId_kind: { companyId: c.employerCompanyId!, kind: 'MAIN' } }, select: { id: true } })
    if (!a) throw new Error('İşveren hesabı bulunamadı')
    return a.id
  }

  private async employeeAccountId(tx: Tx, employeeId: string) {
    const a = await tx.account.findUnique({ where: { playerId_kind: { playerId: employeeId, kind: 'MAIN' } }, select: { id: true } })
    if (!a) throw new Error('Çalışan hesabı bulunamadı')
    return a.id
  }

  /** Bakiye kilitlenerek okunur: denetim ile ödeme arasında başka bir işlem bakiyeyi değiştiremez. */
  private async lockedBalance(tx: Tx, accountId: string) {
    const [row] = await tx.$queryRaw<Array<{ balance: bigint }>>`SELECT balance FROM accounts WHERE id = ${accountId}::uuid FOR UPDATE`
    return row!.balance
  }

  async employerName(tx: Tx | PrismaService, c: Pick<Contract, 'employerType' | 'employerPlayerId' | 'employerDynastyId' | 'employerCompanyId'>) {
    if (c.employerType === 'PLAYER') return (await tx.playerProfile.findUnique({ where: { id: c.employerPlayerId! }, select: { username: true } }))?.username ?? 'İşveren'
    if (c.employerType === 'COMPANY') return (await tx.company.findUnique({ where: { id: c.employerCompanyId! }, select: { name: true } }))?.name ?? 'Şirket'
    return (await tx.dynasty.findUnique({ where: { id: c.employerDynastyId! }, select: { name: true } }))?.name ?? 'Hanedan'
  }

  /** İşveren tarafına bildirim: oyuncu işverene ya da hanedanın işe alım yetkililerine. */
  async notifyEmployer(tx: Tx, c: Pick<Contract, 'employerType' | 'employerPlayerId' | 'employerDynastyId' | 'employerCompanyId'>, n: { kind: string; title: string; body: string; data?: Record<string, unknown> }) {
    let userIds: string[] = []
    if (c.employerType === 'PLAYER') {
      const p = await tx.playerProfile.findUnique({ where: { id: c.employerPlayerId! }, select: { userId: true } })
      userIds = p ? [p.userId] : []
    } else if (c.employerType === 'COMPANY') {
      const officers = await tx.companyOfficer.findMany({ where: { companyId: c.employerCompanyId! }, select: { player: { select: { userId: true } } } })
      userIds = officers.map((o) => o.player.userId)
    } else {
      const officers = await tx.dynastyMember.findMany({
        where: { dynastyId: c.employerDynastyId!, leftAt: null, role: { in: ['HEAD', 'CONSUL', 'ECONOMY_MINISTER'] } },
        select: { player: { select: { userId: true } } },
      })
      userIds = officers.map((o) => o.player.userId)
    }
    for (const userId of userIds) await this.notifications.notify({ userId, ...n }, tx)
  }

  private async notifyEmployee(tx: Tx, c: Contract, n: { kind: string; title: string; body: string }) {
    const p = await tx.playerProfile.findUnique({ where: { id: c.employeeId }, select: { userId: true } })
    if (p) await this.notifications.notify({ userId: p.userId, ...n, data: { contractId: c.id } }, tx)
  }

  event(tx: Tx, contractId: string, kind: string, text: string, data: Record<string, unknown> = {}) {
    return tx.employmentEvent.create({ data: { contractId, kind, text: text.slice(0, 280), data: data as object } })
  }

  /** Tek bir maaş dönemini kapatır: öder ya da borç kaydeder. Güncel sözleşmeyi döndürür. */
  private async payPeriod(tx: Tx, c: Contract): Promise<Contract> {
    const employerName = await this.employerName(tx, c)
    const from = await this.employerAccountId(tx, c)
    const to = await this.employeeAccountId(tx, c.employeeId)
    const amount = c.dailySalary + c.owed
    const period = c.periodsPaid + 1
    const nextStart = c.nextPayAt
    const nextPay = new Date(c.nextPayAt.getTime() + PERIOD_MS)
    const balance = await this.lockedBalance(tx, from)

    let updated: Contract
    if (balance >= amount) {
      const { lines, tax } = await this.tax.incomeLines(tx, from, to, amount)
      await this.ledger.post(tx, {
        type: 'SALARY',
        idempotencyKey: `salary:${c.id}:${period}`,
        description: `Maaş — ${c.title} (${employerName})${c.owed > 0n ? ', birikmiş borç dahil' : ''}${tax > 0n ? ` · gelir vergisi ${formatAkce(tax)}` : ''}`,
        lines,
      })
      updated = await tx.employmentContract.update({
        where: { id: c.id },
        data: { owed: 0n, missedPayments: 0, totalPaid: c.totalPaid + amount, periodsPaid: period, periodStart: nextStart, nextPayAt: nextPay },
      })
      await this.event(tx, c.id, 'PAID', `${period}. dönem maaşı ödendi: ${formatAkce(amount)}${tax > 0n ? ` (gelir vergisi ${formatAkce(tax)}, net ${formatAkce(amount - tax)})` : ''}`, { amount: amount.toString(), period })
    } else {
      const missed = c.missedPayments + 1
      updated = await tx.employmentContract.update({
        where: { id: c.id },
        data: { owed: c.owed + c.dailySalary, missedPayments: missed, periodsPaid: period, periodStart: nextStart, nextPayAt: nextPay },
      })
      await this.event(tx, c.id, 'PAYMENT_MISSED', `${period}. dönem maaşı ödenemedi (işveren bakiyesi yetersiz). Birikmiş borç: ${formatAkce(updated.owed)}`, { period })
      await this.notifyEmployee(tx, c, {
        kind: 'career.payment_missed',
        title: 'Maaşın ödenemedi',
        body: `${employerName} bu dönemki maaşını ödeyemedi. Birikmiş alacağın ${formatAkce(updated.owed)}. Art arda ${MAX_MISSED_PAYMENTS} dönem ödenmezse sözleşme sona erer.`,
      })
      await this.notifyEmployer(tx, c, {
        kind: 'career.payment_missed',
        title: 'Maaş ödenemedi',
        body: `${c.title} pozisyonundaki çalışana ${formatAkce(c.dailySalary)} maaş ödenemedi; bakiye yetersiz. Birikmiş borç ${formatAkce(updated.owed)}.`,
        data: { contractId: c.id },
      })
      if (missed >= MAX_MISSED_PAYMENTS) {
        return this.close(tx, updated, 'UNPAID', `Art arda ${MAX_MISSED_PAYMENTS} dönem maaş ödenmedi.`, { settle: false })
      }
    }
    if (updated.endsAt && updated.nextPayAt.getTime() > updated.endsAt.getTime() + 1000) {
      return this.close(tx, updated, 'EXPIRED', 'Sözleşme süresi doldu.', { settle: false })
    }
    return updated
  }

  /**
   * Sözleşmeyi sonlandırır. settle=true ise içinde bulunulan dönemin geçen kısmının maaşı ve birikmiş borç
   * işverenin hesabından ödenir; bakiye yetmezse ödenemeyen tutar sözleşmede alacak olarak kalır.
   */
  async close(tx: Tx, c: Contract, reason: ContractEndReason, note: string, opts: { settle: boolean; now?: Date } = { settle: true }): Promise<Contract> {
    const now = opts.now ?? new Date()
    let owed = c.owed
    let totalPaid = c.totalPaid
    let settleText = ''
    if (opts.settle) {
      const elapsed = Math.max(0, Math.min(now.getTime(), c.nextPayAt.getTime()) - c.periodStart.getTime())
      const prorated = (c.dailySalary * BigInt(Math.floor(elapsed / 1000))) / BigInt(PERIOD_MS / 1000)
      const amount = prorated + owed
      if (amount > 0n) {
        const from = await this.employerAccountId(tx, c)
        const to = await this.employeeAccountId(tx, c.employeeId)
        if ((await this.lockedBalance(tx, from)) >= amount) {
          const { lines } = await this.tax.incomeLines(tx, from, to, amount)
          await this.ledger.post(tx, {
            type: 'SALARY',
            idempotencyKey: `salary-final:${c.id}`,
            description: `Son maaş (orantılı) — ${c.title}`,
            lines,
          })
          totalPaid += amount
          owed = 0n
          settleText = ` Son dönem için orantılı ${formatAkce(amount)} ödendi.`
        } else {
          owed = amount
          settleText = ` İşveren bakiyesi yetersiz olduğu için ${formatAkce(amount)} ödenemedi; alacak olarak kayıtlı.`
        }
      }
    }
    const ended = await tx.employmentContract.update({
      where: { id: c.id },
      data: { status: 'ENDED', endedAt: now, endReason: reason, endNote: note.slice(0, 280), owed, totalPaid },
    })
    await this.event(tx, c.id, 'ENDED', `${CONTRACT_END_INFO[reason]}. ${note}${settleText}`.trim(), { reason })
    const employerName = await this.employerName(tx, c)
    if (reason !== 'RESIGNED' && reason !== 'REPLACED') {
      await this.notifyEmployee(tx, c, { kind: 'career.contract_ended', title: `${employerName} ile sözleşmen sona erdi`, body: `${CONTRACT_END_INFO[reason]}. ${note}${settleText}` })
    }
    if (reason !== 'FIRED' && reason !== 'EMPLOYER_DISSOLVED') {
      const employee = await tx.playerProfile.findUnique({ where: { id: c.employeeId }, select: { username: true } })
      await this.notifyEmployer(tx, c, { kind: 'career.contract_ended', title: `${employee?.username ?? 'Çalışan'}: sözleşme sona erdi`, body: `${c.title} — ${CONTRACT_END_INFO[reason]}.${settleText}`, data: { contractId: c.id } })
    }
    return ended
  }

  /** Hanedan dağılırken: açık ilanlar kapanır, sözleşmeler kasadan orantılı ödemeyle sona erer. */
  async closeAllForDynasty(tx: Tx, dynastyId: string) {
    await tx.jobListing.updateMany({ where: { employerDynastyId: dynastyId, status: 'OPEN' }, data: { status: 'CLOSED', closedAt: new Date() } })
    await tx.jobApplication.updateMany({ where: { listing: { employerDynastyId: dynastyId }, status: { in: ['PENDING', 'OFFERED'] } }, data: { status: 'EXPIRED', decidedAt: new Date() } })
    const active = await tx.employmentContract.findMany({ where: { employerDynastyId: dynastyId, status: 'ACTIVE' }, select: { id: true } })
    for (const { id } of active) {
      const c = await this.lockContract(tx, id)
      if (c?.status === 'ACTIVE') await this.close(tx, c, 'EMPLOYER_DISSOLVED', 'İşveren hanedan dağıldı.', { settle: true })
    }
  }

  /** Şirket kapanırken: açık ilanlar kapanır, sözleşmeler şirket kasasından orantılı ödemeyle sona erer. */
  async closeAllForCompany(tx: Tx, companyId: string) {
    await tx.jobListing.updateMany({ where: { employerCompanyId: companyId, status: 'OPEN' }, data: { status: 'CLOSED', closedAt: new Date() } })
    await tx.jobApplication.updateMany({ where: { listing: { employerCompanyId: companyId }, status: { in: ['PENDING', 'OFFERED'] } }, data: { status: 'EXPIRED', decidedAt: new Date() } })
    const active = await tx.employmentContract.findMany({ where: { employerCompanyId: companyId, status: 'ACTIVE' }, select: { id: true } })
    for (const { id } of active) {
      const c = await this.lockContract(tx, id)
      if (c?.status === 'ACTIVE') await this.close(tx, c, 'EMPLOYER_DISSOLVED', 'İşveren şirket kapandı.', { settle: true })
    }
  }
}
