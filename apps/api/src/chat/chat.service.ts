import { Injectable } from '@nestjs/common'
import {
  CHAT_KIND_INFO,
  CHAT_RATE_MAX,
  CHAT_RATE_WINDOW_SECONDS,
  CHAT_REPORT_HIDE_THRESHOLD,
  type BlockedPlayerDto,
  type ChatChannelDto,
  type ChatInfoDto,
  type ChatMessageDto,
  type ReportReason,
} from '@hanedan/shared'
import { PrismaService } from '../core/prisma.service.js'
import { RedisService } from '../core/redis.service.js'
import { PresenceService } from '../core/presence.service.js'
import { AuditService } from '../core/audit.service.js'
import { Errors } from '../common/app-exception.js'
import { isUniqueViolation } from '../common/db-errors.js'
import { usernameKey } from '../common/turkish.js'
import type { ClientInfo } from '../common/request.js'
import { PlayersService } from '../players/players.service.js'
import { ChatAccessService, dmPair, type ResolvedChannel } from './chat-access.service.js'

type MessageRow = {
  id: bigint
  channelKey: string
  senderId: string
  body: string
  hiddenReason: string | null
  createdAt: Date
  sender: { id: string; username: string; avatar: number }
}

const senderSelect = { select: { id: true, username: true, avatar: true } } as const

export function messageDto(m: MessageRow, channel: string, viewerId: string | null): ChatMessageDto {
  return {
    id: m.id.toString(),
    channel,
    sender: m.sender,
    body: m.hiddenReason ? '' : m.body,
    hidden: (m.hiddenReason as ChatMessageDto['hidden']) ?? null,
    mine: viewerId === m.senderId,
    createdAt: m.createdAt.toISOString(),
  }
}

@Injectable()
export class ChatService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly presence: PresenceService,
    private readonly audit: AuditService,
    private readonly players: PlayersService,
    private readonly access: ChatAccessService,
  ) {}

  // ---------------------------------------------------------------------------
  // Kanallar
  // ---------------------------------------------------------------------------

  async channels(userId: string): Promise<ChatChannelDto[]> {
    const me = await this.players.requireProfile(userId)
    const [membership, officer, holdings, job, threads, party] = await Promise.all([
      this.prisma.dynastyMember.findFirst({ where: { playerId: me.id, leftAt: null, dynasty: { status: 'ACTIVE' } }, select: { dynasty: { select: { id: true, name: true } } } }),
      this.prisma.companyOfficer.findMany({ where: { playerId: me.id, company: { status: 'ACTIVE' } }, select: { company: { select: { id: true, name: true } } } }),
      this.prisma.shareHolding.findMany({ where: { holderId: me.id, company: { status: 'ACTIVE' } }, select: { company: { select: { id: true, name: true } } } }),
      this.prisma.employmentContract.findMany({ where: { employeeId: me.id, status: 'ACTIVE', employerCompanyId: { not: null }, employerCompany: { status: 'ACTIVE' } }, select: { employerCompany: { select: { id: true, name: true } } } }),
      this.prisma.directThread.findMany({
        where: { OR: [{ aId: me.id }, { bId: me.id }] },
        orderBy: [{ lastMessageAt: { sort: 'desc', nulls: 'last' } }],
        take: 50,
        include: { a: senderSelect, b: senderSelect },
      }),
      this.prisma.partyMember.findFirst({ where: { playerId: me.id, status: 'ACTIVE', party: { status: 'ACTIVE' } }, select: { party: { select: { id: true, name: true } } } }),
    ])
    const companies = new Map<string, string>()
    for (const r of [...officer, ...holdings]) companies.set(r.company.id, r.company.name)
    for (const r of job) if (r.employerCompany) companies.set(r.employerCompany.id, r.employerCompany.name)

    const base: Array<Omit<ChatChannelDto, 'lastMessage' | 'unread'> & { dbKey: string }> = [
      { key: 'global', dbKey: 'global', kind: 'GLOBAL', title: CHAT_KIND_INFO.GLOBAL.name, subtitle: 'Bütün vatandaşlar', peer: null, canPost: true },
    ]
    if (membership) base.push({ key: `dynasty:${membership.dynasty.id}`, dbKey: `dynasty:${membership.dynasty.id}`, kind: 'DYNASTY', title: membership.dynasty.name, subtitle: CHAT_KIND_INFO.DYNASTY.name, peer: null, canPost: true })
    if (party) base.push({ key: `party:${party.party.id}`, dbKey: `party:${party.party.id}`, kind: 'PARTY', title: party.party.name, subtitle: CHAT_KIND_INFO.PARTY.name, peer: null, canPost: true })
    for (const [id, name] of companies) base.push({ key: `company:${id}`, dbKey: `company:${id}`, kind: 'COMPANY', title: name, subtitle: CHAT_KIND_INFO.COMPANY.name, peer: null, canPost: true })
    const peers = threads.map((t) => (t.aId === me.id ? t.b : t.a))
    const online = await this.presence.isOnline(peers.map((p) => p.id))
    const blocked = new Set(await this.access.blockedBy(me.id))
    threads.forEach((t, i) => {
      const peer = peers[i]!
      base.push({
        key: `dm:${peer.id}`,
        dbKey: `dm:${t.id}`,
        kind: 'DIRECT',
        title: peer.username,
        subtitle: blocked.has(peer.id) ? 'Engellendi' : CHAT_KIND_INFO.DIRECT.name,
        peer: { ...peer, online: online.has(peer.id) },
        canPost: !blocked.has(peer.id),
      })
    })
    return Promise.all(
      base.map(async ({ dbKey, ...c }) => ({
        ...c,
        lastMessage: await this.lastMessage(dbKey, blocked),
        unread: await this.unread(me.id, dbKey),
      })),
    )
  }

  private async lastMessage(dbKey: string, blocked: Set<string>) {
    const m = await this.prisma.chatMessage.findFirst({
      where: { channelKey: dbKey, ...(blocked.size ? { senderId: { notIn: [...blocked] } } : {}) },
      orderBy: { id: 'desc' },
      include: { sender: senderSelect },
    })
    if (!m) return null
    return { body: m.hiddenReason ? (m.hiddenReason === 'DELETED' ? 'Mesaj silindi' : 'Mesaj gizlendi') : m.body.slice(0, 120), sender: m.sender.username, createdAt: m.createdAt.toISOString() }
  }

  /** Okunmamış mesaj sayısı (en fazla 99) */
  async unread(playerId: string, dbKey: string) {
    if (!dbKey) return 0
    const st = await this.prisma.chatReadState.findUnique({ where: { playerId_channelKey: { playerId, channelKey: dbKey } }, select: { lastReadId: true } })
    const rows = await this.prisma.$queryRaw<Array<{ n: bigint }>>`
      SELECT count(*)::bigint AS n FROM (
        SELECT 1 FROM chat_messages
        WHERE channel_key = ${dbKey} AND id > ${st?.lastReadId ?? 0n} AND sender_id <> ${playerId}::uuid AND hidden_at IS NULL
          AND sender_id NOT IN (SELECT blocked_id FROM player_blocks WHERE blocker_id = ${playerId}::uuid)
        LIMIT 99
      ) x`
    return Number(rows[0]?.n ?? 0)
  }

  /** Bütün özel mesaj dizilerindeki okunmamış toplam */
  async dmUnread(playerId: string) {
    const threads = await this.prisma.directThread.findMany({ where: { OR: [{ aId: playerId }, { bId: playerId }] }, select: { id: true }, orderBy: { lastMessageAt: { sort: 'desc', nulls: 'last' } }, take: 50 })
    let n = 0
    for (const t of threads) n += await this.unread(playerId, `dm:${t.id}`)
    return n
  }

  // ---------------------------------------------------------------------------
  // Mesajlar
  // ---------------------------------------------------------------------------

  async messages(userId: string, key: string, opts: { before?: bigint; after?: bigint; limit: number }): Promise<ChatInfoDto> {
    const me = await this.players.requireProfile(userId)
    const ch = await this.access.resolve(key, me.id)
    const blocked = await this.access.blockedBy(me.id)
    const channel = await this.channelDto(ch, me.id, blocked)
    if (!ch.dbKey) return { channel, messages: [], hasMore: false, blocked }
    const where = {
      channelKey: ch.dbKey,
      ...(blocked.length ? { senderId: { notIn: blocked } } : {}),
      ...(opts.after != null ? { id: { gt: opts.after } } : opts.before != null ? { id: { lt: opts.before } } : {}),
    }
    const rows = await this.prisma.chatMessage.findMany({
      where,
      orderBy: { id: opts.after != null ? 'asc' : 'desc' },
      take: opts.limit + 1,
      include: { sender: senderSelect },
    })
    const hasMore = rows.length > opts.limit
    const page = rows.slice(0, opts.limit)
    if (opts.after == null) page.reverse()
    return { channel, messages: page.map((m) => messageDto(m, ch.key, me.id)), hasMore, blocked }
  }

  private async channelDto(ch: ResolvedChannel, meId: string, blocked: string[]): Promise<ChatChannelDto> {
    let title: string = CHAT_KIND_INFO[ch.kind].name
    let subtitle = ''
    let peer: ChatChannelDto['peer'] = null
    let canPost = true
    if (ch.kind === 'GLOBAL') subtitle = 'Bütün vatandaşlar'
    if (ch.kind === 'DYNASTY') {
      const d = await this.prisma.dynasty.findUnique({ where: { id: ch.targetId! }, select: { name: true } })
      title = d?.name ?? title
      subtitle = CHAT_KIND_INFO.DYNASTY.name
    }
    if (ch.kind === 'COMPANY') {
      const c = await this.prisma.company.findUnique({ where: { id: ch.targetId! }, select: { name: true } })
      title = c?.name ?? title
      subtitle = CHAT_KIND_INFO.COMPANY.name
    }
    if (ch.kind === 'PARTY') {
      const pt = await this.prisma.politicalParty.findUnique({ where: { id: ch.targetId! }, select: { name: true } })
      title = pt?.name ?? title
      subtitle = CHAT_KIND_INFO.PARTY.name
    }
    if (ch.kind === 'DIRECT') {
      const p = await this.prisma.playerProfile.findUnique({ where: { id: ch.targetId! }, select: { id: true, username: true, avatar: true } })
      const online = await this.presence.isOnline([ch.targetId!])
      peer = { ...p!, online: online.has(p!.id) }
      title = p!.username
      const iBlocked = blocked.includes(p!.id)
      const theyBlocked = !iBlocked && (await this.access.blockedEither(meId, p!.id))
      canPost = !iBlocked && !theyBlocked
      subtitle = iBlocked ? 'Bu oyuncuyu engellediniz' : theyBlocked ? 'Bu oyuncuya mesaj gönderemezsiniz' : CHAT_KIND_INFO.DIRECT.name
    }
    return { key: ch.key, kind: ch.kind, title, subtitle, peer, lastMessage: null, unread: 0, canPost }
  }

  async send(userId: string, key: string, input: { body: string; clientId: string }, client: ClientInfo): Promise<ChatMessageDto> {
    const me = await this.players.requireProfile(userId)
    const ch = await this.access.resolve(key, me.id)

    // Aynı mesaj (clientId) daha önce kaydedildiyse aynısını döndür; hız sınırına sayılmaz
    const existing = await this.prisma.chatMessage.findUnique({ where: { senderId_clientId: { senderId: me.id, clientId: input.clientId } }, include: { sender: senderSelect } })
    if (existing) return messageDto(existing, await this.access.viewerKey(existing.channelKey, me.id), me.id)

    if (ch.kind === 'DIRECT' && (await this.access.blockedEither(me.id, ch.targetId!))) {
      throw Errors.forbidden('Bu oyuncuyla mesajlaşamazsınız (engelleme var).')
    }
    const rk = `chat:rate:${me.id}`
    const n = await this.redis.multi().incr(rk).expire(rk, CHAT_RATE_WINDOW_SECONDS, 'NX').exec()
    if (Number(n?.[0]?.[1] ?? 0) > CHAT_RATE_MAX) throw Errors.tooMany(`Çok hızlı yazıyorsunuz. ${CHAT_RATE_WINDOW_SECONDS} saniyede en fazla ${CHAT_RATE_MAX} mesaj gönderilebilir.`)

    try {
      const m = await this.prisma.$transaction(async (tx) => {
        let dbKey = ch.dbKey
        if (ch.kind === 'DIRECT') {
          const [aId, bId] = dmPair(me.id, ch.targetId!)
          const t = await tx.directThread.upsert({ where: { aId_bId: { aId, bId } }, create: { aId, bId, lastMessageAt: new Date() }, update: { lastMessageAt: new Date() } })
          dbKey = `dm:${t.id}`
        }
        const msg = await tx.chatMessage.create({
          data: { kind: ch.kind, channelKey: dbKey, senderId: me.id, body: input.body, clientId: input.clientId },
          include: { sender: senderSelect },
        })
        await tx.chatReadState.upsert({
          where: { playerId_channelKey: { playerId: me.id, channelKey: dbKey } },
          create: { playerId: me.id, channelKey: dbKey, lastReadId: msg.id },
          update: { lastReadId: msg.id },
        })
        return msg
      })
      void client
      return messageDto(m, ch.key, me.id)
    } catch (e) {
      if (isUniqueViolation(e)) {
        const again = await this.prisma.chatMessage.findUnique({ where: { senderId_clientId: { senderId: me.id, clientId: input.clientId } }, include: { sender: senderSelect } })
        if (again) return messageDto(again, await this.access.viewerKey(again.channelKey, me.id), me.id)
      }
      throw e
    }
  }

  async markRead(userId: string, key: string, lastId: bigint) {
    const me = await this.players.requireProfile(userId)
    const ch = await this.access.resolve(key, me.id)
    if (!ch.dbKey) return { unread: 0 }
    const exists = await this.prisma.chatMessage.count({ where: { id: lastId, channelKey: ch.dbKey } })
    if (!exists) throw Errors.notFound('Mesaj bulunamadı.')
    await this.prisma.$executeRaw`
      INSERT INTO chat_read_states (player_id, channel_key, last_read_id, updated_at)
      VALUES (${me.id}::uuid, ${ch.dbKey}, ${lastId}, now())
      ON CONFLICT (player_id, channel_key) DO UPDATE SET last_read_id = GREATEST(chat_read_states.last_read_id, EXCLUDED.last_read_id), updated_at = now()`
    return { unread: await this.unread(me.id, ch.dbKey) }
  }

  /** Mesaja erişimi denetleyerek getirir */
  private async accessibleMessage(meId: string, id: bigint) {
    const m = await this.prisma.chatMessage.findUnique({ where: { id }, include: { sender: senderSelect } })
    if (!m) throw Errors.notFound('Mesaj bulunamadı.')
    if (m.channelKey !== 'global') {
      const rec = await this.access.recipients(m.channelKey)
      if (!rec?.some((r) => r.playerId === meId)) throw Errors.notFound('Mesaj bulunamadı.')
    }
    return m
  }

  async remove(userId: string, id: bigint) {
    const me = await this.players.requireProfile(userId)
    const m = await this.accessibleMessage(me.id, id)
    if (m.senderId !== me.id) throw Errors.forbidden('Yalnızca kendi mesajınızı silebilirsiniz.')
    if (!m.hiddenAt) await this.prisma.chatMessage.updateMany({ where: { id, hiddenAt: null }, data: { hiddenAt: new Date(), hiddenReason: 'DELETED' } })
    return { ok: true }
  }

  async report(userId: string, id: bigint, input: { reason: ReportReason; note: string }, client: ClientInfo) {
    const me = await this.players.requireProfile(userId)
    const m = await this.accessibleMessage(me.id, id)
    if (m.senderId === me.id) throw Errors.badRequest('OWN_MESSAGE', 'Kendi mesajınızı şikâyet edemezsiniz.')
    const hidden = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM chat_messages WHERE id = ${id} FOR UPDATE`
      try {
        await tx.contentReport.create({ data: { reporterId: me.id, messageId: id, reason: input.reason, note: input.note } })
      } catch (e) {
        if (isUniqueViolation(e)) throw Errors.conflict('ALREADY_REPORTED', 'Bu mesajı zaten şikâyet ettiniz.')
        throw e
      }
      const n = await tx.contentReport.count({ where: { messageId: id } })
      if (n >= CHAT_REPORT_HIDE_THRESHOLD) {
        const r = await tx.chatMessage.updateMany({ where: { id, hiddenAt: null }, data: { hiddenAt: new Date(), hiddenReason: 'REPORTED' } })
        return r.count > 0
      }
      return false
    })
    await this.audit.write({ actorUserId: userId, action: 'chat.report', targetType: 'chat_message', targetId: id.toString(), client, meta: { reason: input.reason, hidden } })
    return { ok: true, hidden }
  }

  // ---------------------------------------------------------------------------
  // Engelleme
  // ---------------------------------------------------------------------------

  async blocks(userId: string): Promise<BlockedPlayerDto[]> {
    const me = await this.players.requireProfile(userId)
    const rows = await this.prisma.playerBlock.findMany({ where: { blockerId: me.id }, orderBy: { createdAt: 'desc' }, include: { blocked: senderSelect } })
    return rows.map((r) => ({ player: r.blocked, createdAt: r.createdAt.toISOString() }))
  }

  async block(userId: string, username: string, client: ClientInfo) {
    const me = await this.players.requireProfile(userId)
    const target = await this.prisma.playerProfile.findUnique({ where: { usernameKey: usernameKey(username) }, select: { id: true } })
    if (!target) throw Errors.notFound('Bu adla bir oyuncu bulunamadı.')
    if (target.id === me.id) throw Errors.badRequest('SELF_BLOCK', 'Kendinizi engelleyemezsiniz.')
    await this.prisma.playerBlock.upsert({ where: { blockerId_blockedId: { blockerId: me.id, blockedId: target.id } }, create: { blockerId: me.id, blockedId: target.id }, update: {} })
    await this.audit.write({ actorUserId: userId, action: 'chat.block', targetType: 'player', targetId: target.id, client })
    return this.blocks(userId)
  }

  async unblock(userId: string, playerId: string) {
    const me = await this.players.requireProfile(userId)
    await this.prisma.playerBlock.deleteMany({ where: { blockerId: me.id, blockedId: playerId } })
    return this.blocks(userId)
  }
}
