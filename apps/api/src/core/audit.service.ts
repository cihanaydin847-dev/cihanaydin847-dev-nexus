import { Injectable, Logger } from '@nestjs/common'
import { PrismaService, type Tx } from './prisma.service.js'
import type { ClientInfo } from '../common/request.js'

export interface AuditInput {
  actorUserId?: string | null
  action: string
  targetType?: string
  targetId?: string
  client?: ClientInfo
  meta?: Record<string, unknown>
}

/** Güvenlik ve yönetim olaylarını değiştirilemez denetim kaydına yazar. */
@Injectable()
export class AuditService {
  private readonly log = new Logger('Audit')
  constructor(private readonly prisma: PrismaService) {}

  async write(input: AuditInput, tx?: Tx) {
    const db = tx ?? this.prisma
    try {
      await db.auditLog.create({
        data: {
          actorUserId: input.actorUserId ?? null,
          action: input.action,
          targetType: input.targetType,
          targetId: input.targetId,
          ip: input.client?.ip ?? null,
          userAgent: input.client?.userAgent ?? null,
          meta: (input.meta ?? {}) as object,
        },
      })
    } catch (e) {
      if (tx) throw e
      this.log.error(`Denetim kaydı yazılamadı (${input.action}): ${(e as Error).message}`)
    }
  }
}
