import { Injectable } from '@nestjs/common'
import {
  PARTY_FOUNDING_FEE,
  PARTY_MAX_BOARD,
  PARTY_ROLE_INFO,
  formatAkce,
  taxOf,
  type FoundPartyInput,
  type PartyBriefDto,
  type PartyDto,
  type PartyRole,
  type UpdatePartyInput,
} from '@hanedan/shared'
import { PrismaService, type Tx } from '../core/prisma.service.js'
import { AuditService } from '../core/audit.service.js'
import { Errors } from '../common/app-exception.js'
import { isUniqueViolation } from '../common/db-errors.js'
import type { ClientInfo } from '../common/request.js'
import { LedgerService } from '../economy/ledger.service.js'
import { TaxService } from '../economy/tax.service.js'
import { PlayersService } from '../players/players.service.js'
import { CompanyCoreService, companyNameKey } from '../companies/company-core.service.js'
import { assertNoPersonalData } from '../media/media.service.js'
import type { PoliticalParty } from '../generated/prisma/client.js'
import { PoliticsCoreService, playerSel } from './politics-core.service.js'

type Db = Tx | PrismaService
const conflict = Errors.conflict

/**
 * PARTİLER — kuruluş (harç hazineye), üyelik (serbest ya da onaylı), genel başkan ve yönetim kurulu, tüzük ve program,
 * parti kasası (bağış, üyelere ödeme), devir. Bir oyuncu aynı anda tek partinin üyesi ya da başvurusu olabilir.
 */
@Injectable()
export class PartiesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly core: CompanyCoreService,
    private readonly pol: PoliticsCoreService,
    private readonly ledger: LedgerService,
    private readonly tax: TaxService,
    private readonly players: PlayersService,
    private readonly audit: AuditService,
  ) {}

  // ---------------------------------------------------------------------------
  // Yardımcılar
  // ---------------------------------------------------------------------------

  async partyAccount(db: Db, partyId: string) {
    const a = await db.account.findUnique({ where: { partyId_kind: { partyId, kind: 'MAIN' } } })
    if (!a) throw new Error('Parti hesabı bulunamadı')
    return a
  }

  private async role(db: Db, partyId: string, playerId: string): Promise<PartyRole | null> {
    const m = await db.partyMember.findUnique({ where: { playerId } })
    return m && m.partyId === partyId && m.status === 'ACTIVE' ? m.role : null
  }

  private async requireManage(db: Db, partyId: string, playerId: string) {
    const r = await this.role(db, partyId, playerId)
    if (r !== 'CHAIR' && r !== 'BOARD') throw Errors.forbidden('Bu işlemi genel başkan ya da yönetim kurulu yapabilir.')
    return r
  }

  private async requireChair(db: Db, partyId: string, playerId: string) {
    if ((await this.role(db, partyId, playerId)) !== 'CHAIR') throw Errors.forbidden('Bu işlemi yalnızca genel başkan yapabilir.')
  }

  /** Merkez Bankası Başkanı tarafsız kalmalı: görevdeyken partiye üye olamaz. */
  private async assertMayJoinParty(db: Db, playerId: string) {
    if ((await this.pol.executiveOffice(db, playerId)) === 'CENTRAL_BANK_GOVERNOR') {
      throw conflict('OFFICE_FORBIDS_PARTY', 'Merkez Bankası Başkanı görevdeyken bir partiye üye olamaz.')
    }
    if (await db.electionCandidate.count({ where: { playerId, status: 'ACTIVE', election: { kind: 'CENTRAL_BANK', countedAt: null } } })) {
      throw conflict('OFFICE_FORBIDS_PARTY', 'Merkez Bankası Başkanlığı adayları seçim sonuçlanana kadar partiye üye olamaz.')
    }
    const m = await db.partyMember.findUnique({ where: { playerId }, include: { party: { select: { name: true } } } })
    if (m) throw conflict(m.status === 'ACTIVE' ? 'ALREADY_IN_PARTY' : 'APPLICATION_PENDING', m.status === 'ACTIVE' ? `Zaten ${m.party.name} üyesisiniz.` : `${m.party.name} için bekleyen başvurunuz var.`)
  }

  /** Partiden ayrılan oyuncunun açık adaylık dönemindeki parti listesi adaylığı düşer. */
  private async dropListCandidacies(tx: Tx, partyId: string, playerId: string) {
    const now = new Date()
    await tx.electionCandidate.updateMany({
      where: { playerId, partyId, status: 'ACTIVE', election: { countedAt: null, votingOpensAt: { gt: now }, kind: 'PARLIAMENT' } },
      data: { status: 'REMOVED', listRank: null },
    })
  }

  private async notifyManagers(tx: Tx, partyId: string, n: { kind: string; title: string; body: string; data?: Record<string, unknown> }) {
    const rows = await tx.partyMember.findMany({ where: { partyId, status: 'ACTIVE', role: { in: ['CHAIR', 'BOARD'] } }, select: { playerId: true } })
    for (const r of rows) await this.core.notifyPlayer(tx, r.playerId, n)
  }

  async briefs(rows: PoliticalParty[]): Promise<PartyBriefDto[]> {
    if (!rows.length) return []
    const ids = rows.map((r) => r.id)
    const [chairs, members, seats] = await Promise.all([
      this.prisma.playerProfile.findMany({ where: { id: { in: rows.map((r) => r.chairId) } }, ...playerSel }),
      this.prisma.partyMember.groupBy({ by: ['partyId'], where: { partyId: { in: ids }, status: 'ACTIVE' }, _count: true }),
      this.prisma.officeTerm.groupBy({ by: ['partyId'], where: { partyId: { in: ids }, office: 'MP', endedAt: null }, _count: true }),
    ])
    return rows.map((p) => ({
      id: p.id,
      name: p.name,
      abbreviation: p.abbreviation,
      color: p.color,
      ideology: p.ideology,
      joinPolicy: p.joinPolicy,
      chair: chairs.find((c) => c.id === p.chairId)!,
      members: members.find((m) => m.partyId === p.id)?._count ?? 0,
      seats: seats.find((s) => s.partyId === p.id)?._count ?? 0,
      createdAt: p.createdAt.toISOString(),
    }))
  }

  // ---------------------------------------------------------------------------
  // Okuma
  // ---------------------------------------------------------------------------

  async list(): Promise<PartyBriefDto[]> {
    const rows = await this.prisma.politicalParty.findMany({ where: { status: 'ACTIVE' }, orderBy: { createdAt: 'asc' }, take: 200 })
    const b = await this.briefs(rows)
    return b.sort((x, y) => y.seats - x.seats || y.members - x.members)
  }

  async detail(userId: string, id: string): Promise<PartyDto> {
    const me = await this.players.requireProfile(userId)
    const p = await this.prisma.politicalParty.findUnique({ where: { id } })
    if (!p || p.status !== 'ACTIVE') throw Errors.notFound('Parti bulunamadı.')
    const [brief] = await this.briefs([p])
    const [rows, mine, account, myOffice, cands] = await Promise.all([
      this.prisma.partyMember.findMany({ where: { partyId: id }, include: { player: playerSel }, orderBy: [{ joinedAt: 'asc' }, { createdAt: 'asc' }] }),
      this.prisma.partyMember.findUnique({ where: { playerId: me.id } }),
      this.partyAccount(this.prisma, id),
      this.pol.executiveOffice(this.prisma, me.id),
      this.prisma.electionCandidate.findMany({ where: { partyId: id, status: 'ACTIVE', election: { countedAt: null } }, include: { player: playerSel, election: { select: { id: true, kind: true } } }, orderBy: [{ listRank: 'asc' }, { createdAt: 'asc' }] }),
    ])
    const terms = await this.prisma.officeTerm.findMany({ where: { playerId: { in: rows.map((r) => r.playerId) }, endedAt: null }, select: { playerId: true, office: true } })
    const myRole = mine && mine.partyId === id && mine.status === 'ACTIVE' ? mine.role : null
    const canManage = myRole === 'CHAIR' || myRole === 'BOARD'
    const order: Record<PartyRole, number> = { CHAIR: 0, BOARD: 1, MEMBER: 2 }
    const dto = (r: (typeof rows)[number]) => ({
      player: r.player,
      role: r.role,
      status: r.status,
      joinedAt: r.joinedAt?.toISOString() ?? null,
      offices: terms.filter((t) => t.playerId === r.playerId).map((t) => t.office),
    })
    return {
      ...brief!,
      charter: p.charter,
      program: p.program,
      roster: rows.filter((r) => r.status === 'ACTIVE').sort((a, b) => order[a.role] - order[b.role]).map(dto),
      applications: canManage ? rows.filter((r) => r.status === 'PENDING').map(dto) : null,
      treasury: canManage ? { number: account.number, balance: account.balance.toString() } : null,
      candidacies: cands.map((c) => ({ electionId: c.election.id, kind: c.election.kind, player: c.player, listRank: c.listRank })),
      viewer: {
        role: myRole,
        pending: !!mine && mine.partyId === id && mine.status === 'PENDING',
        memberElsewhere: !!mine && mine.partyId !== id,
        canManage,
        isChair: myRole === 'CHAIR',
        blockedByOffice: myOffice === 'CENTRAL_BANK_GOVERNOR',
      },
    }
  }

  // ---------------------------------------------------------------------------
  // Kuruluş ve ayarlar
  // ---------------------------------------------------------------------------

  async found(userId: string, input: Required<FoundPartyInput>, client: ClientInfo): Promise<PartyDto> {
    const actor = await this.players.requireProfile(userId)
    const key = `party-found:${actor.id}:${input.idempotencyKey}`
    const id = await this.prisma.$transaction(async (tx) => {
      await this.core.lockPlayers(tx, actor.id)
      const prior = await tx.ledgerTransaction.findUnique({ where: { idempotencyKey: key }, include: { entries: { include: { account: true } } } })
      if (prior) {
        const m = await tx.partyMember.findUnique({ where: { playerId: actor.id } })
        if (m) return m.partyId
      }
      await this.assertMayJoinParty(tx, actor.id)
      assertNoPersonalData(input.charter, input.program, input.ideology)
      const nameKey = companyNameKey(input.name)
      if (await tx.politicalParty.count({ where: { nameKey, status: 'ACTIVE' } })) throw conflict('NAME_TAKEN', 'Bu adla etkin bir parti zaten var.')
      if (await tx.politicalParty.count({ where: { abbreviation: input.abbreviation, status: 'ACTIVE' } })) throw conflict('ABBREVIATION_TAKEN', 'Bu kısaltmayı kullanan etkin bir parti var.')
      const main = await this.core.playerAccount(tx, actor.id)
      if ((await this.core.lockedBalance(tx, main.id)) < BigInt(PARTY_FOUNDING_FEE)) {
        throw Errors.unprocessable('INSUFFICIENT_FUNDS', `Parti kuruluş harcı ${formatAkce(PARTY_FOUNDING_FEE)}.`)
      }
      let p: PoliticalParty
      try {
        p = await tx.politicalParty.create({
          data: { name: input.name, nameKey, abbreviation: input.abbreviation, color: input.color, ideology: input.ideology, charter: input.charter, program: input.program, joinPolicy: input.joinPolicy, chairId: actor.id },
        })
      } catch (e) {
        if (isUniqueViolation(e)) throw conflict('NAME_TAKEN', 'Bu ad ya da kısaltma başka bir etkin partide kullanılıyor.')
        throw e
      }
      await tx.partyMember.create({ data: { partyId: p.id, playerId: actor.id, role: 'CHAIR', status: 'ACTIVE', joinedAt: new Date() } })
      await tx.account.create({ data: { ownerType: 'PARTY', partyId: p.id, name: p.name } })
      await this.ledger.post(tx, {
        type: 'PARTY_FOUNDING',
        idempotencyKey: key,
        description: `${p.name} (${p.abbreviation}) kuruluş harcı`,
        initiatedByUserId: userId,
        lines: [
          { accountId: main.id, amount: -BigInt(PARTY_FOUNDING_FEE) },
          { accountId: await this.tax.treasuryAccountId(tx), amount: BigInt(PARTY_FOUNDING_FEE) },
        ],
      })
      await this.core.record(tx, { kind: 'party.founded', title: `${p.name} (${p.abbreviation}) kuruldu`, body: `Genel başkan: ${actor.username}.`, actorProfileId: actor.id, importance: 2, data: { partyId: p.id } })
      await this.audit.write({ actorUserId: userId, action: 'party.found', targetType: 'political_party', targetId: p.id, client }, tx)
      return p.id
    })
    return this.detail(userId, id)
  }

  async update(userId: string, id: string, input: UpdatePartyInput) {
    const me = await this.players.requireProfile(userId)
    await this.requireChair(this.prisma, id, me.id)
    assertNoPersonalData(input.charter ?? '', input.program ?? '', input.ideology ?? '')
    await this.prisma.politicalParty.update({ where: { id }, data: input })
    return this.detail(userId, id)
  }

  // ---------------------------------------------------------------------------
  // Üyelik
  // ---------------------------------------------------------------------------

  async join(userId: string, id: string) {
    const me = await this.players.requireProfile(userId)
    await this.prisma.$transaction(async (tx) => {
      await this.core.lockPlayers(tx, me.id)
      const p = await this.pol.lockParty(tx, id)
      await this.assertMayJoinParty(tx, me.id)
      if (p.joinPolicy === 'OPEN') {
        await tx.partyMember.create({ data: { partyId: id, playerId: me.id, status: 'ACTIVE', joinedAt: new Date() } })
        await this.core.notifyPlayer(tx, p.chairId, { kind: 'party.joined', title: `${me.username} partiye katıldı`, body: `${p.name} yeni bir üye kazandı.`, data: { partyId: id } })
      } else {
        await tx.partyMember.create({ data: { partyId: id, playerId: me.id, status: 'PENDING' } })
        await this.notifyManagers(tx, id, { kind: 'party.application', title: `${me.username} üyelik başvurusu yaptı`, body: `${p.name} için başvuruyu inceleyin.`, data: { partyId: id } })
      }
    })
    return this.detail(userId, id)
  }

  /** Partiden ayrılma ya da başvuruyu geri çekme. Genel başkan önce görevi devretmelidir. */
  async leave(userId: string, id: string) {
    const me = await this.players.requireProfile(userId)
    await this.prisma.$transaction(async (tx) => {
      await this.core.lockPlayers(tx, me.id)
      const p = await this.pol.lockParty(tx, id)
      const m = await tx.partyMember.findUnique({ where: { playerId: me.id } })
      if (!m || m.partyId !== id) throw conflict('NOT_MEMBER', 'Bu partinin üyesi değilsiniz.')
      if (m.role === 'CHAIR') throw conflict('CHAIR_CANNOT_LEAVE', 'Genel başkan ayrılmadan önce görevi başka bir üyeye devretmelidir.')
      await tx.partyMember.delete({ where: { id: m.id } })
      if (m.status === 'ACTIVE') {
        await this.dropListCandidacies(tx, id, me.id)
        await this.core.notifyPlayer(tx, p.chairId, { kind: 'party.left', title: `${me.username} partiden ayrıldı`, body: p.name, data: { partyId: id } })
      }
    })
    return this.detail(userId, id)
  }

  async decideApplication(userId: string, id: string, playerId: string, accept: boolean, client: ClientInfo) {
    const me = await this.players.requireProfile(userId)
    await this.prisma.$transaction(async (tx) => {
      await this.core.lockPlayers(tx, playerId)
      const p = await this.pol.lockParty(tx, id)
      await this.requireManage(tx, id, me.id)
      const m = await tx.partyMember.findUnique({ where: { playerId } })
      if (!m || m.partyId !== id || m.status !== 'PENDING') throw Errors.notFound('Bekleyen başvuru bulunamadı.')
      if (accept) {
        if ((await this.pol.executiveOffice(tx, playerId)) === 'CENTRAL_BANK_GOVERNOR') throw conflict('OFFICE_FORBIDS_PARTY', 'Merkez Bankası Başkanı partiye üye olamaz.')
        await tx.partyMember.update({ where: { id: m.id }, data: { status: 'ACTIVE', joinedAt: new Date() } })
      } else {
        await tx.partyMember.delete({ where: { id: m.id } })
      }
      await this.core.notifyPlayer(tx, playerId, {
        kind: accept ? 'party.accepted' : 'party.rejected',
        title: accept ? `${p.name} üyeliğiniz onaylandı` : `${p.name} başvurunuz reddedildi`,
        body: accept ? 'Artık parti sohbetine katılabilir ve listeye aday olabilirsiniz.' : 'Başka bir partiye başvurabilirsiniz.',
        data: { partyId: id },
      })
      await this.audit.write({ actorUserId: userId, action: accept ? 'party.application.accept' : 'party.application.reject', targetType: 'political_party', targetId: id, client, meta: { playerId } }, tx)
    })
    return this.detail(userId, id)
  }

  async setRole(userId: string, id: string, playerId: string, role: 'BOARD' | 'MEMBER') {
    const me = await this.players.requireProfile(userId)
    await this.prisma.$transaction(async (tx) => {
      const p = await this.pol.lockParty(tx, id)
      await this.requireChair(tx, id, me.id)
      const m = await tx.partyMember.findUnique({ where: { playerId } })
      if (!m || m.partyId !== id || m.status !== 'ACTIVE') throw Errors.notFound('Üye bulunamadı.')
      if (m.role === 'CHAIR') throw conflict('IS_CHAIR', 'Genel başkanın görevi buradan değiştirilemez; devir kullanın.')
      if (role === 'BOARD' && m.role !== 'BOARD' && (await tx.partyMember.count({ where: { partyId: id, role: 'BOARD' } })) >= PARTY_MAX_BOARD) {
        throw conflict('BOARD_FULL', `Yönetim kurulu en fazla ${PARTY_MAX_BOARD} kişidir.`)
      }
      await tx.partyMember.update({ where: { id: m.id }, data: { role } })
      await this.core.notifyPlayer(tx, playerId, { kind: 'party.role', title: `${p.name}: yeni göreviniz`, body: PARTY_ROLE_INFO[role], data: { partyId: id } })
    })
    return this.detail(userId, id)
  }

  async removeMember(userId: string, id: string, playerId: string, client: ClientInfo) {
    const me = await this.players.requireProfile(userId)
    await this.prisma.$transaction(async (tx) => {
      await this.core.lockPlayers(tx, playerId)
      const p = await this.pol.lockParty(tx, id)
      const myRole = await this.requireManage(tx, id, me.id)
      const m = await tx.partyMember.findUnique({ where: { playerId } })
      if (!m || m.partyId !== id || m.status !== 'ACTIVE') throw Errors.notFound('Üye bulunamadı.')
      if (m.role === 'CHAIR' || (m.role === 'BOARD' && myRole !== 'CHAIR')) throw Errors.forbidden('Bu üyeyi çıkarma yetkiniz yok.')
      await tx.partyMember.delete({ where: { id: m.id } })
      await this.dropListCandidacies(tx, id, playerId)
      await this.core.notifyPlayer(tx, playerId, { kind: 'party.removed', title: `${p.name} üyeliğiniz sona erdi`, body: `${me.username} sizi partiden çıkardı.`, data: { partyId: id } })
      await this.audit.write({ actorUserId: userId, action: 'party.member.remove', targetType: 'political_party', targetId: id, client, meta: { playerId } }, tx)
    })
    return this.detail(userId, id)
  }

  async handover(userId: string, id: string, playerId: string, client: ClientInfo) {
    const me = await this.players.requireProfile(userId)
    await this.prisma.$transaction(async (tx) => {
      const p = await this.pol.lockParty(tx, id)
      await this.requireChair(tx, id, me.id)
      if (playerId === me.id) throw Errors.badRequest('SELF', 'Zaten genel başkansınız.')
      const m = await tx.partyMember.findUnique({ where: { playerId } })
      if (!m || m.partyId !== id || m.status !== 'ACTIVE') throw Errors.notFound('Üye bulunamadı.')
      await tx.partyMember.update({ where: { playerId: me.id }, data: { role: 'BOARD' } })
      await tx.partyMember.update({ where: { id: m.id }, data: { role: 'CHAIR' } })
      await tx.politicalParty.update({ where: { id }, data: { chairId: playerId } })
      const to = await tx.playerProfile.findUniqueOrThrow({ where: { id: playerId }, select: { username: true } })
      await this.core.notifyPlayer(tx, playerId, { kind: 'party.chair', title: `${p.name} genel başkanı oldunuz`, body: `${me.username} görevi size devretti.`, data: { partyId: id } })
      await this.core.record(tx, { kind: 'party.chair', title: `${p.name} genel başkanlığına ${to.username} geldi`, body: `${me.username} görevi devretti.`, actorProfileId: playerId, data: { partyId: id } })
      await this.audit.write({ actorUserId: userId, action: 'party.handover', targetType: 'political_party', targetId: id, client, meta: { playerId } }, tx)
    })
    return this.detail(userId, id)
  }

  // ---------------------------------------------------------------------------
  // Parti kasası
  // ---------------------------------------------------------------------------

  /** Bağış: herhangi bir vatandaş parti kasasına bağış yapar (transfer vergisi bağışçıdan). */
  async donate(userId: string, id: string, input: { amount: number; idempotencyKey: string }, client: ClientInfo) {
    const me = await this.players.requireProfile(userId)
    const key = `party-donate:${me.id}:${input.idempotencyKey}`
    await this.prisma.$transaction(async (tx) => {
      await this.core.lockPlayers(tx, me.id)
      const p = await this.pol.lockParty(tx, id)
      if (await tx.ledgerTransaction.findUnique({ where: { idempotencyKey: key } })) return
      const from = await this.core.playerAccount(tx, me.id)
      const to = await this.partyAccount(tx, id)
      const amount = BigInt(input.amount)
      const tax = taxOf(amount, (await this.tax.policy(tx)).transferTaxBps)
      if ((await this.core.lockedBalance(tx, from.id)) < amount + tax) throw Errors.unprocessable('INSUFFICIENT_FUNDS', `Bakiye yetersiz (bağış + ${formatAkce(tax)} vergi).`)
      const lines = [
        { accountId: from.id, amount: -(amount + tax) },
        { accountId: to.id, amount },
      ]
      if (tax > 0n) lines.push({ accountId: await this.tax.treasuryAccountId(tx), amount: tax })
      await this.ledger.post(tx, { type: 'PARTY_DONATION', idempotencyKey: key, description: `${p.name} partisine bağış`, initiatedByUserId: userId, lines })
      await this.core.notifyPlayer(tx, p.chairId, { kind: 'party.donation', title: `${p.name} kasasına bağış`, body: `${me.username} ${formatAkce(amount)} bağışladı.`, data: { partyId: id } })
      await this.audit.write({ actorUserId: userId, action: 'party.donate', targetType: 'political_party', targetId: id, client, meta: { amount: input.amount } }, tx)
    })
    return this.detail(userId, id)
  }

  /** Genel başkan parti kasasından bir üyeye (kampanya gideri vb.) ödeme yapar; gelir vergisi kesilir. */
  async payout(userId: string, id: string, input: { username: string; amount: number; note: string; idempotencyKey: string }, client: ClientInfo) {
    const me = await this.players.requireProfile(userId)
    const target = await this.core.playerByName(this.prisma, input.username)
    const key = `party-payout:${id}:${input.idempotencyKey}`
    await this.prisma.$transaction(async (tx) => {
      await this.core.lockPlayers(tx, target.id)
      const p = await this.pol.lockParty(tx, id)
      await this.requireChair(tx, id, me.id)
      if (await tx.ledgerTransaction.findUnique({ where: { idempotencyKey: key } })) return
      const m = await tx.partyMember.findUnique({ where: { playerId: target.id } })
      if (!m || m.partyId !== id || m.status !== 'ACTIVE') throw conflict('NOT_MEMBER', 'Ödeme yalnızca etkin parti üyelerine yapılabilir.')
      const from = await this.partyAccount(tx, id)
      if ((await this.core.lockedBalance(tx, from.id)) < BigInt(input.amount)) throw Errors.unprocessable('INSUFFICIENT_FUNDS', 'Parti kasası yetersiz.')
      const to = await this.core.playerAccount(tx, target.id)
      const { lines, net } = await this.tax.incomeLines(tx, from.id, to.id, BigInt(input.amount))
      await this.ledger.post(tx, { type: 'PARTY_PAYOUT', idempotencyKey: key, description: `${p.name} → ${target.username}${input.note ? `: ${input.note}` : ''}`, initiatedByUserId: userId, lines })
      await this.core.notifyPlayer(tx, target.id, { kind: 'party.payout', title: `${p.name} kasasından ödeme`, body: `${formatAkce(net)} hesabınıza geçti.`, data: { partyId: id } })
      await this.audit.write({ actorUserId: userId, action: 'party.payout', targetType: 'political_party', targetId: id, client, meta: { to: target.id, amount: input.amount } }, tx)
    })
    return this.detail(userId, id)
  }
}
