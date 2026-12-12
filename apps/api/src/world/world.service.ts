import { Injectable } from '@nestjs/common'
import type { WorldEventDto, WorldStatsDto } from '@hanedan/shared'
import { PrismaService, type Tx } from '../core/prisma.service.js'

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
  constructor(private readonly prisma: PrismaService) {}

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
    return rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      title: r.title,
      body: r.body,
      actor: r.actor,
      createdAt: r.createdAt.toISOString(),
    }))
  }

  async stats(): Promise<WorldStatsDto> {
    const since = new Date(Date.now() - 5 * 60_000)
    const [citizens, recentlyActive, dynasties] = await Promise.all([
      this.prisma.playerProfile.count(),
      this.prisma.playerProfile.count({ where: { lastSeenAt: { gte: since } } }),
      this.prisma.dynasty.count({ where: { status: 'ACTIVE' } }),
    ])
    // Şirket sistemi Aşama 6'da gelecek; tablo henüz yok, sayı gerçekten sıfır.
    return { citizens, dynasties, companies: 0, onlineNow: recentlyActive }
  }
}
