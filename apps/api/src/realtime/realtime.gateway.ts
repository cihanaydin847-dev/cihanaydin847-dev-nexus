import { Inject, Logger, type OnModuleDestroy } from '@nestjs/common'
import { type OnGatewayConnection, type OnGatewayDisconnect, type OnGatewayInit, SubscribeMessage, WebSocketGateway, WebSocketServer } from '@nestjs/websockets'
import { SkipThrottle } from '@nestjs/throttler'
import type { Server, Socket } from 'socket.io'
import { Public } from '../common/decorators.js'
import type { NotificationDto, ServerEvents, SyncRequest, SyncResponse } from '@hanedan/shared'
import { ENV, type Env } from '../config/env.js'
import { PrismaService } from '../core/prisma.service.js'
import { RedisService } from '../core/redis.service.js'
import { PresenceService } from '../core/presence.service.js'
import { TokenService } from '../auth/token.service.js'
import { toDto as notificationDto } from '../notifications/notifications.service.js'
import { WorldService } from '../world/world.service.js'
import { MediaService } from '../media/media.service.js'
import { SeasonsService } from '../seasons/seasons.service.js'
import { ChatAccessService } from '../chat/chat-access.service.js'
import { ChatService, messageDto } from '../chat/chat.service.js'
import { PgListenerService, type RtPayload } from './pg-listener.service.js'

interface SocketData {
  userId: string
  sessionId: string
  playerId: string
}
type AppSocket = Socket<Record<string, never>, ServerEvents, Record<string, never>, SocketData>
type AppServer = Server<Record<string, never>, ServerEvents, Record<string, never>, SocketData>

const userRoom = (userId: string) => `u:${userId}`
const sessionRoom = (sid: string) => `s:${sid}`
const WORLD = 'world'
/** IP başına dakikada en fazla bağlantı denemesi */
const CONNECT_LIMIT_PER_MINUTE = 30

/**
 * Socket.IO sunucusu. Bağlantı yalnızca geçerli erişim token'ı + açık oturum + vatandaşlık ile kabul edilir.
 * İstemciden gelen tek olay "sync"; bütün durum değişiklikleri REST üzerinden yapılır ve veritabanına yazıldıktan
 * sonra pg_notify ile buraya ulaşır. Odalar: u:<kullanıcı>, s:<oturum>, world. Kurum/özel sohbet mesajları her
 * yayında güncel üyelik sorgulanarak kişisel odalara gönderilir; böylece üyelikten çıkan biri mesaj almaz.
 */
// HTTP guard'ları (kimlik, hız sınırı) soket olaylarına uygulanmaz: kimlik bağlantı ara katmanında,
// bağlantı hız sınırı Redis'te denetlenir.
@Public()
@SkipThrottle()
@WebSocketGateway({ path: '/socket.io', serveClient: false, maxHttpBufferSize: 16_000 })
export class RealtimeGateway implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect, OnModuleDestroy {
  @WebSocketServer() server!: AppServer
  private readonly log = new Logger('Realtime')
  private timers: NodeJS.Timeout[] = []

  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly presence: PresenceService,
    private readonly tokens: TokenService,
    private readonly world: WorldService,
    private readonly seasons: SeasonsService,
    private readonly access: ChatAccessService,
    private readonly chat: ChatService,
    private readonly listener: PgListenerService,
    private readonly media: MediaService,
  ) {}

  async afterInit(server: AppServer) {
    server.use((socket, next) => {
      this.authenticate(socket as AppSocket)
        .then(() => next())
        .catch((e: Error) => next(Object.assign(new Error(e.message), { data: { code: e.message } })))
    })
    await this.listener.start((p) => void this.dispatch(p).catch((e: Error) => this.log.error(`Olay iletilemedi (${p.t}): ${e.message}`)))
    if (this.env.NODE_ENV !== 'test') {
      this.timers.push(setInterval(() => void this.heartbeat().catch(() => {}), 20_000))
      this.timers.push(setInterval(() => void this.sweepPresence().catch(() => {}), 30_000))
      this.timers.push(setInterval(() => void this.checkSeasonPhase().catch(() => {}), 60_000))
    }
  }

  onModuleDestroy() {
    for (const t of this.timers) clearInterval(t)
  }

  private clientIp(socket: AppSocket) {
    const fwd = socket.handshake.headers['x-forwarded-for']
    if (this.env.TRUST_PROXY > 0 && typeof fwd === 'string') return fwd.split(',')[0]!.trim()
    return socket.handshake.address
  }

  private async authenticate(socket: AppSocket) {
    const key = `rl:ws:${this.clientIp(socket)}`
    const r = await this.redis.multi().incr(key).expire(key, 60, 'NX').exec()
    if (Number(r?.[0]?.[1] ?? 0) > CONNECT_LIMIT_PER_MINUTE) throw new Error('RATE_LIMITED')
    const token = (socket.handshake.auth as { token?: unknown } | undefined)?.token
    if (typeof token !== 'string' || !token) throw new Error('UNAUTHORIZED')
    let payload
    try {
      payload = await this.tokens.verifyAccess(token)
    } catch {
      throw new Error('UNAUTHORIZED')
    }
    const session = await this.prisma.session.findUnique({
      where: { id: payload.sid },
      select: { userId: true, revokedAt: true, expiresAt: true, user: { select: { status: true, profile: { select: { id: true } } } } },
    })
    if (!session || session.userId !== payload.sub || session.revokedAt || session.expiresAt < new Date()) throw new Error('UNAUTHORIZED')
    if (session.user.status !== 'ACTIVE') throw new Error('FORBIDDEN')
    if (!session.user.profile) throw new Error('NO_PROFILE')
    socket.data = { userId: payload.sub, sessionId: payload.sid, playerId: session.user.profile.id }
  }

  async handleConnection(socket: AppSocket) {
    if (!socket.data?.playerId) return void socket.disconnect(true)
    await socket.join([userRoom(socket.data.userId), sessionRoom(socket.data.sessionId), WORLD])
    await this.presence.connect(socket.data.playerId, socket.id).catch((e: Error) => this.log.warn(`Çevrimiçi kaydı yazılamadı: ${e.message}`))
  }

  async handleDisconnect(socket: AppSocket) {
    if (!socket.data?.playerId) return
    await this.presence.disconnect(socket.data.playerId, socket.id).catch(() => {})
  }

  /** Yeniden bağlanan istemci kaçırdığı bildirimleri ve sayaçları ister */
  @SubscribeMessage('sync')
  async sync(socket: AppSocket, body: SyncRequest | undefined): Promise<SyncResponse> {
    const { userId, playerId } = socket.data
    const after = typeof body?.notificationsAfter === 'string' && /^[0-9a-f-]{36}$/.test(body.notificationsAfter) ? body.notificationsAfter : null
    const rows = await this.prisma.notification.findMany({
      where: { userId, ...(after ? { id: { gt: after } } : {}) },
      orderBy: { id: after ? 'asc' : 'desc' },
      take: after ? 50 : 20,
    })
    if (!after) rows.reverse()
    const [unread, dmUnread, online] = await Promise.all([
      this.prisma.notification.count({ where: { userId, readAt: null } }),
      this.chat.dmUnread(playerId),
      this.presence.count(),
    ])
    return { notifications: rows.map(notificationDto) as NotificationDto[], unread, dmUnread, online }
  }

  // ---------------------------------------------------------------------------
  // Veritabanı olaylarını istemcilere iletme
  // ---------------------------------------------------------------------------

  async dispatch(p: RtPayload) {
    switch (p.t) {
      case 'notification': {
        const n = await this.prisma.notification.findUnique({ where: { id: String(p.id) } })
        if (!n) return
        const unread = await this.prisma.notification.count({ where: { userId: n.userId, readAt: null } })
        this.server.to(userRoom(n.userId)).emit('notification:new', { notification: notificationDto(n), unread })
        return
      }
      case 'chat':
      case 'chat_hidden':
        return this.dispatchChat(BigInt(String(p.id)), p.t === 'chat_hidden')
      case 'history': {
        const ev = await this.world.publicEvent(String(p.id))
        if (ev) this.server.to(WORLD).emit('world:event', { event: ev })
        return
      }
      case 'article': {
        const article = await this.media.briefById(String(p.id))
        if (article) this.server.to(WORLD).emit('media:article_published', { article })
        return
      }
      case 'election_turnout':
        this.server.to(WORLD).emit('election:turnout', { electionId: String(p.id), turnout: Number(p.n) })
        return
      case 'election_result':
        this.server.to(WORLD).emit('election:result', { electionId: String(p.id) })
        return
      case 'law':
        this.server.to(WORLD).emit('law:updated', { lawId: String(p.id), status: String(p.s), yes: Number(p.y), no: Number(p.n), abstain: Number(p.a) })
        return
      case 'ledger': {
        const e = await this.prisma.ledgerEntry.findUnique({
          where: { id: BigInt(String(p.id)) },
          select: { amount: true, balanceAfter: true, transaction: { select: { id: true, type: true, description: true } }, account: { select: { kind: true, player: { select: { userId: true } } } } },
        })
        if (!e?.account.player) return
        this.server.to(userRoom(e.account.player.userId)).emit('economy:transaction', {
          transactionId: e.transaction.id,
          type: e.transaction.type,
          description: e.transaction.description,
          amount: e.amount.toString(),
          balance: e.balanceAfter.toString(),
          accountKind: e.account.kind,
        })
        return
      }
      case 'member_joined':
      case 'member_left': {
        const dynastyId = String(p.d)
        const player = await this.prisma.playerProfile.findUnique({ where: { id: String(p.p) }, select: { id: true, username: true, avatar: true, userId: true } })
        if (!player) return
        const rec = (await this.access.recipients(`dynasty:${dynastyId}`)) ?? []
        const rooms = new Set([...rec.map((r) => userRoom(r.userId)), userRoom(player.userId)])
        const { userId: _u, ...brief } = player
        this.server.to([...rooms]).emit(p.t === 'member_joined' ? 'dynasty:member_joined' : 'dynasty:member_left', { dynastyId, player: brief })
        return
      }
      case 'share_trade': {
        const t = await this.prisma.shareTrade.findUnique({ where: { id: String(p.id) }, select: { companyId: true, shares: true, pricePerShare: true } })
        if (!t) return
        const last = await this.prisma.shareTrade.findFirst({ where: { companyId: t.companyId, pricePerShare: { gt: 0 } }, orderBy: { createdAt: 'desc' }, select: { pricePerShare: true } })
        this.server.to(WORLD).emit('company:share_changed', { companyId: t.companyId, shares: t.shares, pricePerShare: t.pricePerShare.toString(), lastPrice: last?.pricePerShare.toString() ?? null })
        return
      }
      case 'presence': {
        const online = await this.presence.count()
        this.server.to(WORLD).emit(p.on ? 'player:online' : 'player:offline', { playerId: String(p.p), online })
        return
      }
      case 'season_phase': {
        this.server.to(WORLD).emit('season:phase_changed', { season: await this.seasons.current() })
        return
      }
      case 'session_revoked': {
        const room = sessionRoom(String(p.s))
        this.server.to(room).emit('session:revoked', { reason: 'Oturum kapatıldı.' })
        this.server.in(room).disconnectSockets(true)
        return
      }
      case 'user_blocked': {
        const room = userRoom(String(p.u))
        this.server.to(room).emit('session:revoked', { reason: 'Hesap erişimi kısıtlandı.' })
        this.server.in(room).disconnectSockets(true)
        return
      }
    }
  }

  private async dispatchChat(id: bigint, hidden: boolean) {
    const m = await this.prisma.chatMessage.findUnique({ where: { id }, include: { sender: { select: { id: true, username: true, avatar: true } } } })
    if (!m) return
    const rec = await this.access.recipients(m.channelKey)
    if (rec === null) {
      // Genel sohbet: herkese; engellenen oyuncunun mesajını istemci gizler (geçmiş sunucuda süzülür)
      if (hidden) this.server.to(WORLD).emit('chat:message_hidden', { channel: 'global', id: m.id.toString(), reason: m.hiddenReason as 'DELETED' | 'REPORTED' })
      else this.server.to(WORLD).emit('chat:new_message', { message: messageDto(m, 'global', null) })
      return
    }
    const blockers = new Set((await this.prisma.playerBlock.findMany({ where: { blockedId: m.senderId }, select: { blockerId: true } })).map((b) => b.blockerId))
    for (const r of rec) {
      if (r.playerId !== m.senderId && blockers.has(r.playerId)) continue
      const channel = await this.access.viewerKey(m.channelKey, r.playerId)
      const room = this.server.to(userRoom(r.userId))
      if (hidden) room.emit('chat:message_hidden', { channel, id: m.id.toString(), reason: m.hiddenReason as 'DELETED' | 'REPORTED' })
      else room.emit('chat:new_message', { message: messageDto(m, channel, r.playerId) })
    }
  }

  // ---------------------------------------------------------------------------
  // Zamanlanmış işler
  // ---------------------------------------------------------------------------

  async heartbeat() {
    const sockets = await this.server.local.fetchSockets()
    await this.presence.heartbeat(sockets.filter((s) => s.data?.playerId).map((s) => ({ playerId: s.data.playerId, socketId: s.id })))
  }

  async sweepPresence() {
    const lock = await this.redis.set('hanedan:lock:presence-sweep', '1', 'PX', 25_000, 'NX')
    if (lock) await this.presence.sweep()
  }

  /** Sezon evresi değişince bütün oyunculara duyurulur */
  async checkSeasonPhase() {
    const lock = await this.redis.set('hanedan:lock:season-phase', '1', 'PX', 55_000, 'NX')
    if (!lock) return
    const s = await this.seasons.current()
    const key = `${s.id}:${s.phase.id}`
    const prev = await this.redis.getset('hanedan:season-phase', key)
    if (prev && prev !== key) {
      const payload = JSON.stringify({ t: 'season_phase' })
      await this.prisma.$executeRaw`SELECT pg_notify('hanedan_rt', ${payload})`
    }
  }
}
