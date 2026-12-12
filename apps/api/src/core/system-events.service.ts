import { Injectable, Logger } from '@nestjs/common'
import { PrismaService } from './prisma.service.js'

/** Sunucu hatalarını veritabanına kaydeder (yönetim panelinde incelenmek üzere). */
@Injectable()
export class SystemEventsService {
  private readonly log = new Logger('SystemEvents')
  constructor(private readonly prisma: PrismaService) {}

  async record(level: 'error' | 'warn' | 'info', source: string, message: string, requestId?: string, meta: Record<string, unknown> = {}) {
    try {
      await this.prisma.systemEvent.create({
        data: { level, source: source.slice(0, 60), message: message.slice(0, 1000), requestId, meta: meta as object },
      })
    } catch (e) {
      this.log.error(`Sistem olayı yazılamadı: ${(e as Error).message}`)
    }
  }
}
