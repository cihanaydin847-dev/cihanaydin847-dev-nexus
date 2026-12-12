import { Injectable } from '@nestjs/common'
import {
  BUDGET_HOLDERS,
  OFFICE_INFO,
  VOTER_MIN_CITIZEN_HOURS,
  budgetSystemCode,
  type BudgetHolder,
  type Office,
  type OfficeEndReason,
  type OfficeHolderDto,
  type PlayerRef,
} from '@hanedan/shared'
import { PrismaService, type Tx } from '../core/prisma.service.js'
import { Errors } from '../common/app-exception.js'

type Db = Tx | PrismaService
export const playerSel = { select: { id: true, username: true, avatar: true } } as const
export const partyBadgeSel = { select: { id: true, abbreviation: true, color: true, name: true } } as const

/**
 * Siyasetin ortak yardımcıları: makam sorguları, görev bitirme, bütçe hesapları, seçmen uygunluğu, kilitler.
 * Kilit sırası: oyuncu kilitleri → `hanedan:politics` (makam/meclis/seçim değişiklikleri) → parti kilidi → satırlar.
 */
@Injectable()
export class PoliticsCoreService {
  constructor(private readonly prisma: PrismaService) {}

  /** Makam, meclis ve seçim sonuçlarını değiştiren her işlem bu tek kilidi alır (yarış koşulu olmaz). */
  async lockPolitics(tx: Tx) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('hanedan:politics'))`
  }

  async lockParty(tx: Tx, id: string) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'hanedan:party:' + id}))`
    const p = await tx.politicalParty.findUnique({ where: { id } })
    if (!p || p.status !== 'ACTIVE') throw Errors.notFound('Parti bulunamadı.')
    return p
  }

  async holder(db: Db, office: Office) {
    return db.officeTerm.findFirst({ where: { office, endedAt: null }, include: { player: playerSel, party: { select: { id: true, abbreviation: true, color: true } } } })
  }

  async officesOf(db: Db, playerId: string): Promise<Office[]> {
    const rows = await db.officeTerm.findMany({ where: { playerId, endedAt: null }, select: { office: true } })
    return rows.map((r) => r.office)
  }

  async executiveOffice(db: Db, playerId: string): Promise<Office | null> {
    const t = await db.officeTerm.findFirst({ where: { playerId, endedAt: null, office: { not: 'MP' } }, select: { office: true } })
    return t?.office ?? null
  }

  async isMp(db: Db, playerId: string) {
    return (await db.officeTerm.count({ where: { playerId, office: 'MP', endedAt: null } })) > 0
  }

  async requireOffice(db: Db, playerId: string, ...offices: Office[]) {
    const t = await db.officeTerm.findFirst({ where: { playerId, endedAt: null, office: { in: offices } } })
    if (!t) throw Errors.forbidden(`Bu işlem için ${offices.map((o) => OFFICE_INFO[o].name).join(' ya da ')} olmalısınız.`)
    return t
  }

  async filledSeats(db: Db) {
    return db.officeTerm.count({ where: { office: 'MP', endedAt: null } })
  }

  /** Görevleri bitirir. Hükümet Başkanı düşerse bakanlar da düşer (CABINET_FELL). */
  async endTerms(tx: Tx, where: { office?: Office | { in: Office[] }; playerId?: string }, reason: OfficeEndReason) {
    const now = new Date()
    const ending = await tx.officeTerm.findMany({ where: { ...where, endedAt: null }, select: { id: true, office: true, playerId: true } })
    if (!ending.length) return ending
    await tx.officeTerm.updateMany({ where: { id: { in: ending.map((t) => t.id) } }, data: { endedAt: now, endReason: reason } })
    if (ending.some((t) => t.office === 'PRIME_MINISTER') && reason !== 'ELECTION') {
      const cabinet = await tx.officeTerm.findMany({ where: { office: { in: ['MINISTER_ECONOMY', 'MINISTER_MEDIA', 'MINISTER_SPORTS', 'MINISTER_PUBLIC_WORKS'] }, endedAt: null }, select: { id: true, office: true, playerId: true } })
      if (cabinet.length) await tx.officeTerm.updateMany({ where: { id: { in: cabinet.map((t) => t.id) } }, data: { endedAt: now, endReason: 'CABINET_FELL' } })
      ending.push(...cabinet)
    }
    return ending
  }

  async budgetAccount(db: Db, holder: BudgetHolder) {
    const a = await db.account.findUnique({ where: { systemCode: budgetSystemCode(holder) } })
    if (!a) throw new Error(`Bütçe hesabı yok: ${holder}`)
    return a
  }

  async budgetAccounts(db: Db) {
    const rows = await db.account.findMany({ where: { systemCode: { in: BUDGET_HOLDERS.map(budgetSystemCode) } } })
    return new Map(BUDGET_HOLDERS.map((h) => [h, rows.find((r) => r.systemCode === budgetSystemCode(h))!]))
  }

  /** Oy ve adaylık: vatandaşlık oy verme başlamadan en az 24 saat önce alınmış olmalı (yeni açılan hesaplar oy kullanamaz). */
  citizenEligible(joinedAt: Date, votingOpensAt: Date) {
    return joinedAt.getTime() <= votingOpensAt.getTime() - VOTER_MIN_CITIZEN_HOURS * 3_600_000
  }

  async partyOf(db: Db, playerId: string) {
    return db.partyMember.findUnique({ where: { playerId }, include: { party: true } })
  }

  async officeHolders(db: Db, offices: readonly Office[]): Promise<OfficeHolderDto[]> {
    const terms = await db.officeTerm.findMany({ where: { office: { in: [...offices] }, endedAt: null }, include: { player: playerSel, party: { select: { id: true, abbreviation: true, color: true } } } })
    return offices.map((office) => {
      const t = terms.find((x) => x.office === office)
      return { office, name: OFFICE_INFO[office].name, holder: t?.player ?? null, party: t?.party ?? null, since: t?.startedAt.toISOString() ?? null, seatNo: t?.seatNo ?? null }
    })
  }

  ref(p: PlayerRef): PlayerRef {
    return { id: p.id, username: p.username, avatar: p.avatar }
  }
}
