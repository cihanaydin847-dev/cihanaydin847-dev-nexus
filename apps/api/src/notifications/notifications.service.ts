import { Injectable } from '@nestjs/common'
import type { NotificationDto } from '@hanedan/shared'
import { PrismaService, type Tx } from '../core/prisma.service.js'
import { Errors } from '../common/app-exception.js'

export interface NotifyInput {
  userId: string
  kind: string
  title: string
  body: string
  data?: Record<string, unknown>
}

@Injectable()
export class NotificationsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Bildirim oluşturur. İşlem tamamlanınca veritabanı tetikleyicisi (pg_notify) Socket.IO ile anında iletir. */
  async notify(input: NotifyInput, tx?: Tx) {
    const db = tx ?? this.prisma
    return db.notification.create({
      data: { userId: input.userId, kind: input.kind, title: input.title.slice(0, 120), body: input.body.slice(0, 500), data: (input.data ?? {}) as object },
    })
  }

  async list(userId: string, limit: number, before?: string): Promise<NotificationDto[]> {
    const rows = await this.prisma.notification.findMany({
      where: { userId, ...(before ? { id: { lt: before } } : {}) },
      orderBy: { id: 'desc' },
      take: limit,
    })
    return rows.map(toDto)
  }

  unreadCount(userId: string) {
    return this.prisma.notification.count({ where: { userId, readAt: null } })
  }

  async markRead(userId: string, id: string) {
    const r = await this.prisma.notification.updateMany({ where: { id, userId, readAt: null }, data: { readAt: new Date() } })
    if (r.count === 0) {
      const exists = await this.prisma.notification.count({ where: { id, userId } })
      if (!exists) throw Errors.notFound('Bildirim bulunamadı.')
    }
  }

  async markAllRead(userId: string) {
    const r = await this.prisma.notification.updateMany({ where: { userId, readAt: null }, data: { readAt: new Date() } })
    return r.count
  }
}

export function toDto(n: { id: string; kind: string; title: string; body: string; readAt: Date | null; createdAt: Date }): NotificationDto {
  return { id: n.id, kind: n.kind, title: n.title, body: n.body, readAt: n.readAt?.toISOString() ?? null, createdAt: n.createdAt.toISOString() }
}
