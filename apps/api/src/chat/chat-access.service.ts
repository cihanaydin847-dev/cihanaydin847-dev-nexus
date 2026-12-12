import { Injectable } from '@nestjs/common'
import { parseChatKey, type ChatKind } from '@hanedan/shared'
import { PrismaService } from '../core/prisma.service.js'
import { Errors } from '../common/app-exception.js'

/** Sunucudaki kanal: istemci anahtarı (dm:<oyuncu>) veritabanı anahtarına (dm:<dizi>) çevrilir. */
export interface ResolvedChannel {
  kind: ChatKind
  /** Veritabanındaki anahtar */
  dbKey: string
  /** İzleyiciye göre anahtar */
  key: string
  /** DYNASTY/COMPANY/PARTY: kurum kimliği · DIRECT: karşı oyuncu */
  targetId: string | null
  /** DIRECT: dizi (henüz yoksa null) */
  threadId: string | null
}

export const dmPair = (x: string, y: string): [string, string] => (x < y ? [x, y] : [y, x])

/** Kanal erişimi: yalnızca sunucuda, her istekte güncel üyelikten hesaplanır. */
@Injectable()
export class ChatAccessService {
  constructor(private readonly prisma: PrismaService) {}

  async isDynastyMember(dynastyId: string, playerId: string) {
    const n = await this.prisma.dynastyMember.count({ where: { dynastyId, playerId, leftAt: null, dynasty: { status: 'ACTIVE' } } })
    return n > 0
  }

  async isCompanyMember(companyId: string, playerId: string) {
    const c = await this.prisma.company.findUnique({ where: { id: companyId }, select: { status: true } })
    if (!c || c.status !== 'ACTIVE') return false
    const [o, h, e] = await Promise.all([
      this.prisma.companyOfficer.count({ where: { companyId, playerId } }),
      this.prisma.shareHolding.count({ where: { companyId, holderId: playerId } }),
      this.prisma.employmentContract.count({ where: { employerCompanyId: companyId, employeeId: playerId, status: 'ACTIVE' } }),
    ])
    return o + h + e > 0
  }

  async isPartyMember(partyId: string, playerId: string) {
    const n = await this.prisma.partyMember.count({ where: { partyId, playerId, status: 'ACTIVE', party: { status: 'ACTIVE' } } })
    return n > 0
  }

  /** Kanalı çözer ve erişimi denetler. Erişim yoksa 404 (kanalın varlığı sızdırılmaz). */
  async resolve(key: string, playerId: string): Promise<ResolvedChannel> {
    const p = parseChatKey(key)
    if (!p) throw Errors.notFound('Sohbet bulunamadı.')
    if (p.kind === 'GLOBAL') return { kind: 'GLOBAL', dbKey: 'global', key: 'global', targetId: null, threadId: null }
    if (p.kind === 'DYNASTY') {
      if (!(await this.isDynastyMember(p.id!, playerId))) throw Errors.notFound('Sohbet bulunamadı.')
      return { kind: 'DYNASTY', dbKey: key, key, targetId: p.id, threadId: null }
    }
    if (p.kind === 'COMPANY') {
      if (!(await this.isCompanyMember(p.id!, playerId))) throw Errors.notFound('Sohbet bulunamadı.')
      return { kind: 'COMPANY', dbKey: key, key, targetId: p.id, threadId: null }
    }
    if (p.kind === 'PARTY') {
      if (!(await this.isPartyMember(p.id!, playerId))) throw Errors.notFound('Sohbet bulunamadı.')
      return { kind: 'PARTY', dbKey: key, key, targetId: p.id, threadId: null }
    }
    const peer = p.id!
    if (peer === playerId) throw Errors.badRequest('SELF_MESSAGE', 'Kendinize mesaj gönderemezsiniz.')
    const exists = await this.prisma.playerProfile.count({ where: { id: peer } })
    if (!exists) throw Errors.notFound('Oyuncu bulunamadı.')
    const [aId, bId] = dmPair(playerId, peer)
    const t = await this.prisma.directThread.findUnique({ where: { aId_bId: { aId, bId } }, select: { id: true } })
    return { kind: 'DIRECT', dbKey: t ? `dm:${t.id}` : '', key, targetId: peer, threadId: t?.id ?? null }
  }

  /** Bir kanaldaki mesajı alacak kullanıcılar (userId, playerId). GLOBAL için null: herkese yayın. */
  async recipients(dbKey: string): Promise<Array<{ userId: string; playerId: string }> | null> {
    if (dbKey === 'global') return null
    const [prefix, id] = dbKey.split(':') as [string, string]
    if (prefix === 'dynasty') {
      const rows = await this.prisma.dynastyMember.findMany({ where: { dynastyId: id, leftAt: null }, select: { player: { select: { id: true, userId: true } } } })
      return rows.map((r) => ({ userId: r.player.userId, playerId: r.player.id }))
    }
    if (prefix === 'company') {
      const [o, h, e] = await Promise.all([
        this.prisma.companyOfficer.findMany({ where: { companyId: id }, select: { player: { select: { id: true, userId: true } } } }),
        this.prisma.shareHolding.findMany({ where: { companyId: id }, select: { holder: { select: { id: true, userId: true } } } }),
        this.prisma.employmentContract.findMany({ where: { employerCompanyId: id, status: 'ACTIVE' }, select: { employee: { select: { id: true, userId: true } } } }),
      ])
      const m = new Map<string, string>()
      for (const r of o) m.set(r.player.id, r.player.userId)
      for (const r of h) m.set(r.holder.id, r.holder.userId)
      for (const r of e) m.set(r.employee.id, r.employee.userId)
      return [...m].map(([playerId, userId]) => ({ playerId, userId }))
    }
    if (prefix === 'party') {
      const rows = await this.prisma.partyMember.findMany({ where: { partyId: id, status: 'ACTIVE' }, select: { player: { select: { id: true, userId: true } } } })
      return rows.map((r) => ({ userId: r.player.userId, playerId: r.player.id }))
    }
    const t = await this.prisma.directThread.findUnique({ where: { id }, select: { a: { select: { id: true, userId: true } }, b: { select: { id: true, userId: true } } } })
    if (!t) return []
    return [
      { playerId: t.a.id, userId: t.a.userId },
      { playerId: t.b.id, userId: t.b.userId },
    ]
  }

  /** Veritabanı anahtarını alıcıya göre istemci anahtarına çevirir */
  async viewerKey(dbKey: string, viewerPlayerId: string) {
    if (!dbKey.startsWith('dm:')) return dbKey
    const t = await this.prisma.directThread.findUnique({ where: { id: dbKey.slice(3) }, select: { aId: true, bId: true } })
    if (!t) return dbKey
    return `dm:${t.aId === viewerPlayerId ? t.bId : t.aId}`
  }

  /** Engelleme (her iki yön) */
  async blockedEither(x: string, y: string) {
    const n = await this.prisma.playerBlock.count({ where: { OR: [{ blockerId: x, blockedId: y }, { blockerId: y, blockedId: x }] } })
    return n > 0
  }

  async blockedBy(playerId: string) {
    const rows = await this.prisma.playerBlock.findMany({ where: { blockerId: playerId }, select: { blockedId: true } })
    return rows.map((r) => r.blockedId)
  }
}
