import { Injectable } from '@nestjs/common'
import type { WorldEventDto, WorldStatsDto } from '@hanedan/shared'
import { PrismaService, type Tx } from '../core/prisma.service.js'
import { PresenceService } from '../core/presence.service.js'

type EventRow = { id: string; kind: string; title: string; body: string; createdAt: Date; actor: { id: string; username: string; avatar: number } | null }
function eventDto(r: EventRow): WorldEventDto {
  return { id: r.id, kind: r.kind, title: r.title, body: r.body, actor: r.actor, createdAt: r.createdAt.toISOString() }
}

export interface HistoryInput {
  kind: string
  title: string
  body?: string
  importance?: 1 | 2 | 3
  actorProfileId?: string | null
  seasonId?: string | null
  /** Olay bir hanedanın tarihine aitse */
  dynastyId?: string | null
  /** false: yalnızca hanedan tarihinde görünür, dünya gündemine çıkmaz */
  isPublic?: boolean
  data?: Record<string, unknown>
}

/** Dünya gündemi ve tarih arşivi. Olaylar yalnızca gerçek oyuncu eylemlerinden doğar. */
@Injectable()
export class WorldService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly presence: PresenceService,
  ) {}

  record(input: HistoryInput, tx?: Tx) {
    const db = tx ?? this.prisma
    return db.historyEvent.create({
      data: {
        kind: input.kind,
        title: input.title.slice(0, 160),
        body: (input.body ?? '').slice(0, 500),
        importance: input.importance ?? 1,
        actorProfileId: input.actorProfileId ?? null,
        seasonId: input.seasonId ?? null,
        dynastyId: input.dynastyId ?? null,
        isPublic: input.isPublic ?? true,
        data: (input.data ?? {}) as object,
      },
    })
  }

  async agenda(limit: number, before?: string): Promise<WorldEventDto[]> {
    const rows = await this.prisma.historyEvent.findMany({
      where: { isPublic: true, ...(before ? { id: { lt: before } } : {}) },
      orderBy: { id: 'desc' },
      take: limit,
      include: { actor: { select: { id: true, username: true, avatar: true } } },
    })
    return rows.map(eventDto)
  }

  /** Canlı yayın için tek olay (yalnızca dünya gündemine açık olanlar) */
  async publicEvent(id: string): Promise<WorldEventDto | null> {
    const r = await this.prisma.historyEvent.findUnique({ where: { id }, include: { actor: { select: { id: true, username: true, avatar: true } } } })
    return r && r.isPublic ? eventDto(r) : null
  }

  async stats(): Promise<WorldStatsDto> {
    const [citizens, online, dynasties, companies, outlets, clubs, parties] = await Promise.all([
      this.prisma.playerProfile.count(),
      this.presence.count().catch(() => null),
      this.prisma.dynasty.count({ where: { status: 'ACTIVE' } }),
      this.prisma.company.count({ where: { status: 'ACTIVE' } }),
      this.prisma.mediaOutlet.count({ where: { status: 'ACTIVE' } }),
      this.prisma.sportsClub.count({ where: { status: 'ACTIVE' } }),
      this.prisma.politicalParty.count({ where: { status: 'ACTIVE' } }),
    ])
    // Çevrimiçi: şu anda açık Socket.IO bağlantısı olan oyuncu sayısı (Redis); Redis yoksa bilinmiyor (null)
    return { citizens, dynasties, companies, outlets, clubs, parties, onlineNow: online }
  }
}
