import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common'
import { SEASON_LENGTH_DAYS, seasonDay, seasonPhaseForDay, type SeasonDto } from '@hanedan/shared'
import { PrismaService } from '../core/prisma.service.js'

/**
 * Sezon takvimi. İlk açılışta (veya aktif sezon yoksa) 30 günlük yeni sezon başlatır.
 * Sezon kapanışı, sıralamalar ve sezon geçişi Aşama 11'de geliştirilecek; o zamana kadar
 * süresi dolan sezon "Sezon Finali" aşamasında bekler.
 */
@Injectable()
export class SeasonsService implements OnApplicationBootstrap {
  private readonly log = new Logger('Sezon')
  constructor(private readonly prisma: PrismaService) {}

  async onApplicationBootstrap() {
    await this.ensureActiveSeason()
  }

  async ensureActiveSeason() {
    return this.prisma.$transaction(async (tx) => {
      // Birden fazla sunucu aynı anda açılırsa yalnızca biri sezon oluşturur
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('hanedan:season'))`
      const active = await tx.season.findFirst({ where: { status: 'ACTIVE' } })
      if (active) return active
      const last = await tx.season.findFirst({ orderBy: { number: 'desc' }, select: { number: true } })
      const startsAt = new Date()
      const created = await tx.season.create({
        data: {
          number: (last?.number ?? 0) + 1,
          startsAt,
          endsAt: new Date(startsAt.getTime() + SEASON_LENGTH_DAYS * 86_400_000),
        },
      })
      this.log.log(`Sezon ${created.number} başladı`)
      return created
    })
  }

  async current(): Promise<SeasonDto> {
    const s = (await this.prisma.season.findFirst({ where: { status: 'ACTIVE' } })) ?? (await this.ensureActiveSeason())
    const day = seasonDay(s.startsAt)
    const phase = seasonPhaseForDay(day)
    return {
      id: s.id,
      number: s.number,
      startsAt: s.startsAt.toISOString(),
      endsAt: s.endsAt.toISOString(),
      day,
      phase: { id: phase.id, name: phase.name, text: phase.text },
    }
  }
}
