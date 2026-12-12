import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common'
import {
  BREACH_REPUTATION_PENALTY,
  COMPLETION_REPUTATION_BONUS,
  TRADE_CATEGORY_INFO,
  TRADE_CONTRACT_BREACH_AFTER_MISSES,
  TRADE_CONTRACT_OFFER_TTL_DAYS,
  formatAkce,
  taxOf,
  type TradeContractDto,
  type TradeContractInput,
} from '@hanedan/shared'
import { PrismaService, type Tx } from '../core/prisma.service.js'
import { RedisService } from '../core/redis.service.js'
import { AuditService } from '../core/audit.service.js'
import { ENV, type Env } from '../config/env.js'
import { Errors } from '../common/app-exception.js'
import type { ClientInfo } from '../common/request.js'
import { LedgerService, type LedgerLine } from '../economy/ledger.service.js'
import { TaxService } from '../economy/tax.service.js'
import { PlayersService } from '../players/players.service.js'
import { CompanyCoreService, type Party } from './company-core.service.js'
import { CompaniesService } from './companies.service.js'
import type { TradeContract } from '../generated/prisma/client.js'

const conflict = Errors.conflict
const PERIOD_MS = 86_400_000

const payerOf = (c: TradeContract): Party => (c.payerType === 'PLAYER' ? { type: 'PLAYER', id: c.payerPlayerId! } : { type: 'COMPANY', id: c.payerCompanyId! })
const payeeOf = (c: TradeContract): Party => (c.payeeType === 'PLAYER' ? { type: 'PLAYER', id: c.payeePlayerId! } : { type: 'COMPANY', id: c.payeeCompanyId! })
const proposerOf = (c: TradeContract) => (c.proposerSide === 'PAYER' ? payerOf(c) : payeeOf(c))
const responderOf = (c: TradeContract) => (c.proposerSide === 'PAYER' ? payeeOf(c) : payerOf(c))
const sameParty = (a: Party, b: Party) => a.type === b.type && a.id === b.id

/**
 * TİCARİ SÖZLEŞMELER — oyuncular ve şirketler arasında tedarik, hizmet, iş birliği anlaşmaları.
 * Ödeyen taraf ilk taksiti kabulde, sonrakileri her 24 saatte bir öder (otomatik). Ödenemeyen taksit ertelenir;
 * art arda TRADE_CONTRACT_BREACH_AFTER_MISSES kez ödenemezse sözleşme ihlal edilmiş sayılır ve ödeyenin itibarı düşer.
 * Alacaklı taraf sözleşmeyi istediği an sonlandırabilir; ödeyen taraf tek taraflı çıkamaz.
 * Hizmeti veren şirketin aynı anda yürütebileceği sözleşme sayısı çalışan sayısıyla sınırlıdır.
 */
@Injectable()
export class TradeContractsService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('Ticari sözleşmeler')
  private timer: NodeJS.Timeout | null = null

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly core: CompanyCoreService,
    private readonly companies: CompaniesService,
    private readonly ledger: LedgerService,
    private readonly tax: TaxService,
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
    try {
      const got = await this.redis.set('hanedan:lock:trade-contracts', '1', 'PX', 55_000, 'NX')
      if (got !== 'OK') return
      const n = await this.runDue()
      if (n) this.log.log(`${n} sözleşme ödemesi işlendi`)
    } catch (e) {
      this.log.error(`Zamanlanmış görev hatası: ${(e as Error).message}`)
    }
  }

  /** Vadesi gelen taksitler, süresi dolan teklifler ve kararlar. Testlerde doğrudan çağrılır. */
  async runDue(now = new Date()) {
    await this.prisma.tradeContract.updateMany({ where: { status: 'PROPOSED', expiresAt: { lte: now } }, data: { status: 'EXPIRED', closedAt: now } })
    await this.companies.expireProposals()
    const due = await this.prisma.tradeContract.findMany({ where: { status: 'ACTIVE', nextDueAt: { lte: now } }, orderBy: { nextDueAt: 'asc' }, take: 200, select: { id: true } })
    let n = 0
    for (const { id } of due) {
      n += await this.prisma.$transaction(async (tx) => {
        let c = await this.lock(tx, id)
        let k = 0
        while (c && c.status === 'ACTIVE' && c.nextDueAt && c.nextDueAt <= now && k < 30) {
          c = await this.collect(tx, c)
          k++
        }
        return k
      })
    }
    return n
  }

  private async lock(tx: Tx, id: string) {
    await tx.$queryRaw`SELECT id FROM trade_contracts WHERE id = ${id}::uuid FOR UPDATE`
    return tx.tradeContract.findUnique({ where: { id } })
  }

  private event(tx: Tx, contractId: string, kind: string, text: string) {
    return tx.tradeContractEvent.create({ data: { contractId, kind, text: text.slice(0, 280) } })
  }

  /** Bir taksidi öder (yetecek bakiye varsa). Ödendiyse true. */
  private async payInstallment(tx: Tx, c: TradeContract) {
    const payer = payerOf(c)
    const from = await this.core.partyAccountId(tx, payer)
    const to = await this.core.partyAccountId(tx, payeeOf(c))
    const { transferTaxBps } = await this.tax.policy(tx)
    const tax = taxOf(c.amountPerInstallment, transferTaxBps)
    if ((await this.core.lockedBalance(tx, from)) < c.amountPerInstallment + tax) return false
    const no = c.installmentsPaid + 1
    const lines: LedgerLine[] = [
      { accountId: from, amount: -(c.amountPerInstallment + tax) },
      { accountId: to, amount: c.amountPerInstallment },
    ]
    if (tax > 0n) lines.push({ accountId: await this.tax.treasuryAccountId(tx), amount: tax })
    await this.ledger.post(tx, { type: 'TRADE_PAYMENT', idempotencyKey: `trade:${c.id}:${no}`, description: `Sözleşme “${c.title}” — taksit ${no}/${c.installments}`, lines })
    return true
  }

  /** Vadesi gelen taksidi tahsil eder; tamamlanma ve ihlal durumlarını işler. */
  private async collect(tx: Tx, c: TradeContract): Promise<TradeContract> {
    const now = new Date()
    const next = new Date(c.nextDueAt!.getTime() + PERIOD_MS)
    const payer = payerOf(c)
    const payee = payeeOf(c)
    if (await this.payInstallment(tx, c)) {
      const paid = c.installmentsPaid + 1
      const done = paid >= c.installments
      const u = await tx.tradeContract.update({
        where: { id: c.id },
        data: { installmentsPaid: paid, totalPaid: c.totalPaid + c.amountPerInstallment, missedPayments: 0, ...(done ? { status: 'COMPLETED', closedAt: now, nextDueAt: null } : { nextDueAt: next }) },
      })
      await this.event(tx, c.id, 'PAID', `Taksit ${paid}/${c.installments} ödendi (${formatAkce(c.amountPerInstallment)}).`)
      if (done) await this.complete(tx, u)
      return u
    }
    const missed = c.missedPayments + 1
    const payerRef = await this.core.partyRef(tx, payer)
    if (missed >= TRADE_CONTRACT_BREACH_AFTER_MISSES) {
      const u = await tx.tradeContract.update({ where: { id: c.id }, data: { missedPayments: missed, status: 'BREACHED', closedAt: now, nextDueAt: null } })
      await this.event(tx, c.id, 'BREACHED', `${payerRef.name} art arda ${missed} taksiti ödemedi; sözleşme ihlal edildi.`)
      await this.core.adjustReputation(tx, payer, -BREACH_REPUTATION_PENALTY)
      const payeeRef = await this.core.partyRef(tx, payee)
      await this.core.record(tx, { kind: 'trade.breached', title: `${payerRef.name} sözleşmeyi ihlal etti`, body: `${payeeRef.name} ile yapılan “${c.title}” sözleşmesinin taksitleri ödenmedi.`, importance: 2 })
      const n = { kind: 'trade.breached', title: `Sözleşme ihlal edildi: ${c.title}`, body: `${payerRef.name} art arda ${missed} taksiti ödemedi. Ödenen: ${formatAkce(c.totalPaid)}.`, data: { contractId: c.id } }
      await this.core.notifyParty(tx, payee, n)
      await this.core.notifyParty(tx, payer, n)
      return u
    }
    const u = await tx.tradeContract.update({ where: { id: c.id }, data: { missedPayments: missed, nextDueAt: next } })
    await this.event(tx, c.id, 'MISSED', `${payerRef.name} taksiti ödeyemedi (${missed}/${TRADE_CONTRACT_BREACH_AFTER_MISSES}). Bir sonraki dönemde yeniden denenecek.`)
    await this.core.notifyParty(tx, payer, { kind: 'trade.missed', title: `Taksit ödenemedi: ${c.title}`, body: `Hesapta yeterli para yok. Art arda ${TRADE_CONTRACT_BREACH_AFTER_MISSES} taksit ödenmezse sözleşme ihlal edilmiş sayılır.`, data: { contractId: c.id } })
    return u
  }

  private async complete(tx: Tx, c: TradeContract) {
    await this.core.adjustReputation(tx, payerOf(c), COMPLETION_REPUTATION_BONUS)
    await this.core.adjustReputation(tx, payeeOf(c), COMPLETION_REPUTATION_BONUS)
    await this.event(tx, c.id, 'COMPLETED', 'Tüm taksitler ödendi; sözleşme tamamlandı.')
    const n = { kind: 'trade.completed', title: `Sözleşme tamamlandı: ${c.title}`, body: `Toplam ${formatAkce(c.amountPerInstallment * BigInt(c.installments))} ödendi.`, data: { contractId: c.id } }
    await this.core.notifyParty(tx, payerOf(c), n)
    await this.core.notifyParty(tx, payeeOf(c), n)
  }

  // ---------------------------------------------------------------------------
  // Teklif, kabul, ret, sonlandırma
  // ---------------------------------------------------------------------------

  async create(userId: string, input: Required<Omit<TradeContractInput, 'asCompanyId'>> & Pick<TradeContractInput, 'asCompanyId'>, client: ClientInfo) {
    const actor = await this.players.requireProfile(userId)
    const id = await this.prisma.$transaction(async (tx) => {
      const me: Party = input.asCompanyId ? { type: 'COMPANY', id: input.asCompanyId } : { type: 'PLAYER', id: actor.id }
      if (me.type === 'COMPANY') await this.core.requireManage(tx, me.id, actor.id)
      const other = await this.core.resolveParty(tx, input.counterpartyType, input.counterparty)
      if (sameParty(me, other)) throw Errors.badRequest('SELF_CONTRACT', 'Kendinizle sözleşme yapamazsınız.')
      if (me.type === 'PLAYER' && other.type === 'COMPANY' && (await this.core.canManage(tx, other.id, actor.id))) {
        throw Errors.badRequest('SELF_CONTRACT', 'Yöneticisi olduğunuz şirketle kendi adınıza sözleşme yapamazsınız.')
      }
      const [payer, payee] = input.proposerRole === 'PAYER' ? [me, other] : [other, me]
      const c = await tx.tradeContract.create({
        data: {
          category: input.category,
          title: input.title,
          terms: input.terms,
          payerType: payer.type,
          payerPlayerId: payer.type === 'PLAYER' ? payer.id : null,
          payerCompanyId: payer.type === 'COMPANY' ? payer.id : null,
          payeeType: payee.type,
          payeePlayerId: payee.type === 'PLAYER' ? payee.id : null,
          payeeCompanyId: payee.type === 'COMPANY' ? payee.id : null,
          proposerSide: input.proposerRole,
          createdById: actor.id,
          amountPerInstallment: BigInt(input.amountPerInstallment),
          installments: input.installments,
          expiresAt: new Date(Date.now() + TRADE_CONTRACT_OFFER_TTL_DAYS * PERIOD_MS),
        },
      })
      const meRef = await this.core.partyRef(tx, me)
      await this.event(tx, c.id, 'PROPOSED', `${meRef.name} sözleşme teklif etti${meRef.type === 'COMPANY' ? ` (${actor.username})` : ''}.`)
      const total = BigInt(input.amountPerInstallment) * BigInt(input.installments)
      await this.core.notifyParty(tx, other, {
        kind: 'trade.proposed',
        title: `Sözleşme teklifi: ${input.title}`,
        body: `${meRef.name}, ${TRADE_CATEGORY_INFO[input.category]} sözleşmesi teklif etti: ${input.installments} × ${formatAkce(input.amountPerInstallment)} = ${formatAkce(total)} (${input.proposerRole === 'PAYER' ? 'size ödeme yapacak' : 'sizden ödeme bekliyor'}).`,
        data: { contractId: c.id },
      })
      await this.audit.write({ actorUserId: userId, action: 'trade.propose', targetType: 'trade_contract', targetId: c.id, client, meta: { payer, payee, amount: input.amountPerInstallment, installments: input.installments } }, tx)
      return c.id
    })
    return this.detail(userId, id)
  }

  async accept(userId: string, id: string, client: ClientInfo) {
    const actor = await this.players.requireProfile(userId)
    const c0 = await this.prisma.tradeContract.findUnique({ where: { id } })
    if (!c0) throw Errors.notFound('Sözleşme bulunamadı.')
    await this.prisma.$transaction(async (tx) => {
      const companies = [payerOf(c0), payeeOf(c0)].filter((p) => p.type === 'COMPANY').map((p) => p.id)
      await this.core.lockCompanies(tx, ...companies)
      const c = (await this.lock(tx, id))!
      if (!(await this.core.canActFor(tx, actor.id, responderOf(c)))) throw Errors.forbidden('Bu teklifi yalnızca karşı taraf kabul edebilir.')
      if (c.status !== 'PROPOSED') throw conflict('CONTRACT_CLOSED', 'Bu teklif artık yanıt beklemiyor.')
      if (c.expiresAt && c.expiresAt <= new Date()) {
        await tx.tradeContract.update({ where: { id }, data: { status: 'EXPIRED', closedAt: new Date() } })
        throw conflict('CONTRACT_EXPIRED', 'Bu teklifin süresi dolmuş.')
      }
      for (const cid of companies) {
        const co = await tx.company.findUniqueOrThrow({ where: { id: cid } })
        if (co.status !== 'ACTIVE') throw conflict('COMPANY_DISSOLVED', `${co.name} kapanmış.`)
      }
      const payee = payeeOf(c)
      if (payee.type === 'COMPANY') {
        const cap = await this.core.capacity(tx, payee.id)
        if (cap.activeContracts >= cap.contracts) {
          throw conflict('CONTRACT_CAPACITY', `Hizmeti verecek şirket en fazla ${cap.contracts} sözleşme yürütebilir (çalışan sayısıyla artar).`)
        }
      }
      if (!(await this.payInstallment(tx, c))) {
        const payerRef = await this.core.partyRef(tx, payerOf(c))
        throw Errors.unprocessable('INSUFFICIENT_FUNDS', `${payerRef.name} ilk taksiti (vergi dahil) ödeyecek bakiyeye sahip değil.`)
      }
      const done = c.installments === 1
      const now = new Date()
      const u = await tx.tradeContract.update({
        where: { id },
        data: {
          status: done ? 'COMPLETED' : 'ACTIVE',
          installmentsPaid: 1,
          totalPaid: c.amountPerInstallment,
          expiresAt: null,
          nextDueAt: done ? null : new Date(now.getTime() + PERIOD_MS),
          closedAt: done ? now : null,
        },
      })
      const responderRef = await this.core.partyRef(tx, responderOf(c))
      await this.event(tx, id, 'ACCEPTED', `${responderRef.name} kabul etti${responderRef.type === 'COMPANY' ? ` (${actor.username})` : ''}. İlk taksit ödendi.`)
      await this.core.notifyParty(tx, proposerOf(c), { kind: 'trade.accepted', title: `Sözleşme kabul edildi: ${c.title}`, body: `${responderRef.name} teklifinizi kabul etti; ilk taksit ödendi.`, data: { contractId: id } })
      if (done) await this.complete(tx, u)
      await this.audit.write({ actorUserId: userId, action: 'trade.accept', targetType: 'trade_contract', targetId: id, client }, tx)
    })
    return this.detail(userId, id)
  }

  /** Karşı taraf reddeder (decline) ya da teklifi veren geri çeker (cancel). */
  async close(userId: string, id: string, mode: 'decline' | 'cancel', client: ClientInfo) {
    const actor = await this.players.requireProfile(userId)
    await this.prisma.$transaction(async (tx) => {
      const c = await this.lock(tx, id)
      if (!c) throw Errors.notFound('Sözleşme bulunamadı.')
      const side = mode === 'decline' ? responderOf(c) : proposerOf(c)
      if (!(await this.core.canActFor(tx, actor.id, side))) throw Errors.forbidden(mode === 'decline' ? 'Bu teklifi yalnızca karşı taraf reddedebilir.' : 'Teklifi yalnızca veren taraf geri çekebilir.')
      if (c.status !== 'PROPOSED') throw conflict('CONTRACT_CLOSED', 'Bu teklif artık yanıt beklemiyor.')
      await tx.tradeContract.update({ where: { id }, data: { status: mode === 'decline' ? 'DECLINED' : 'CANCELLED', closedAt: new Date(), expiresAt: null } })
      const ref = await this.core.partyRef(tx, side)
      await this.event(tx, id, mode === 'decline' ? 'DECLINED' : 'CANCELLED', mode === 'decline' ? `${ref.name} reddetti.` : `${ref.name} teklifi geri çekti.`)
      await this.core.notifyParty(tx, mode === 'decline' ? proposerOf(c) : responderOf(c), {
        kind: `trade.${mode === 'decline' ? 'declined' : 'cancelled'}`,
        title: `${mode === 'decline' ? 'Sözleşme reddedildi' : 'Teklif geri çekildi'}: ${c.title}`,
        body: `${ref.name} ${mode === 'decline' ? 'teklifinizi reddetti' : 'teklifini geri çekti'}.`,
        data: { contractId: id },
      })
      await this.audit.write({ actorUserId: userId, action: `trade.${mode}`, targetType: 'trade_contract', targetId: id, client }, tx)
    })
    return this.detail(userId, id)
  }

  /** Alacaklı taraf yürürlükteki sözleşmeyi sonlandırır; ödeyen kalan taksitlerden kurtulur. */
  async release(userId: string, id: string, client: ClientInfo) {
    const actor = await this.players.requireProfile(userId)
    await this.prisma.$transaction(async (tx) => {
      const c = await this.lock(tx, id)
      if (!c) throw Errors.notFound('Sözleşme bulunamadı.')
      if (!(await this.core.canActFor(tx, actor.id, payeeOf(c)))) throw Errors.forbidden('Sözleşmeyi yalnızca ödeme alan taraf sonlandırabilir.')
      if (c.status !== 'ACTIVE') throw conflict('CONTRACT_CLOSED', 'Bu sözleşme yürürlükte değil.')
      await tx.tradeContract.update({ where: { id }, data: { status: 'RELEASED', closedAt: new Date(), nextDueAt: null } })
      const ref = await this.core.partyRef(tx, payeeOf(c))
      await this.event(tx, id, 'RELEASED', `${ref.name} sözleşmeyi sonlandırdı; kalan taksitler alınmayacak.`)
      await this.core.notifyParty(tx, payerOf(c), { kind: 'trade.released', title: `Sözleşme sonlandırıldı: ${c.title}`, body: `${ref.name} sözleşmeyi sonlandırdı; kalan ${c.installments - c.installmentsPaid} taksit alınmayacak.`, data: { contractId: id } })
      await this.audit.write({ actorUserId: userId, action: 'trade.release', targetType: 'trade_contract', targetId: id, client }, tx)
    })
    return this.detail(userId, id)
  }

  // ---------------------------------------------------------------------------
  // Okuma
  // ---------------------------------------------------------------------------

  private async dtos(rows: TradeContract[], viewerId: string, withEvents = false): Promise<TradeContractDto[]> {
    const managed = new Set((await this.prisma.companyOfficer.findMany({ where: { playerId: viewerId, company: { status: 'ACTIVE' } }, select: { companyId: true } })).map((o) => o.companyId))
    const mine = (p: Party) => (p.type === 'PLAYER' ? p.id === viewerId : managed.has(p.id))
    const out: TradeContractDto[] = []
    for (const c of rows) {
      const payer = payerOf(c)
      const payee = payeeOf(c)
      const myRole = mine(payer) ? 'PAYER' : mine(payee) ? 'PAYEE' : null
      const events = withEvents ? await this.prisma.tradeContractEvent.findMany({ where: { contractId: c.id }, orderBy: { id: 'desc' }, take: 30 }) : []
      out.push({
        id: c.id,
        category: c.category,
        title: c.title,
        terms: c.terms,
        payer: await this.core.partyRef(this.prisma, payer),
        payee: await this.core.partyRef(this.prisma, payee),
        proposerSide: c.proposerSide as 'PAYER' | 'PAYEE',
        amountPerInstallment: c.amountPerInstallment.toString(),
        installments: c.installments,
        installmentsPaid: c.installmentsPaid,
        totalPaid: c.totalPaid.toString(),
        missedPayments: c.missedPayments,
        status: c.status,
        nextDueAt: c.nextDueAt?.toISOString() ?? null,
        expiresAt: c.status === 'PROPOSED' ? (c.expiresAt?.toISOString() ?? null) : null,
        createdAt: c.createdAt.toISOString(),
        closedAt: c.closedAt?.toISOString() ?? null,
        myRole,
        canAccept: c.status === 'PROPOSED' && mine(responderOf(c)),
        canCancel: c.status === 'PROPOSED' && mine(proposerOf(c)),
        canRelease: c.status === 'ACTIVE' && mine(payee),
        events: events.map((e) => ({ id: e.id.toString(), kind: e.kind, text: e.text, createdAt: e.createdAt.toISOString() })),
      })
    }
    return out
  }

  async mine(userId: string) {
    const actor = await this.players.requireProfile(userId)
    await this.prisma.tradeContract.updateMany({ where: { status: 'PROPOSED', expiresAt: { lte: new Date() } }, data: { status: 'EXPIRED', closedAt: new Date() } })
    const companyIds = (await this.prisma.companyOfficer.findMany({ where: { playerId: actor.id }, select: { companyId: true } })).map((o) => o.companyId)
    const rows = await this.prisma.tradeContract.findMany({
      where: {
        OR: [
          { payerPlayerId: actor.id },
          { payeePlayerId: actor.id },
          ...(companyIds.length ? [{ payerCompanyId: { in: companyIds } }, { payeeCompanyId: { in: companyIds } }] : []),
        ],
      },
      orderBy: [{ createdAt: 'desc' }],
      take: 100,
    })
    return this.dtos(rows, actor.id)
  }

  async detail(userId: string, id: string): Promise<TradeContractDto> {
    const actor = await this.players.requireProfile(userId)
    const c = await this.prisma.tradeContract.findUnique({ where: { id } })
    if (!c) throw Errors.notFound('Sözleşme bulunamadı.')
    const visible = async (p: Party) => (p.type === 'PLAYER' ? p.id === actor.id : this.core.isInsider(this.prisma, p.id, actor.id))
    if (!(await visible(payerOf(c))) && !(await visible(payeeOf(c)))) throw Errors.notFound('Sözleşme bulunamadı.')
    return (await this.dtos([c], actor.id, true))[0]!
  }
}
