import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common'
import { paginationSchema } from '@hanedan/shared'
import { Auth } from '../common/decorators.js'
import { ZodPipe } from '../common/zod.pipe.js'
import type { AuthContext } from '../common/request.js'
import { NotificationsService } from './notifications.service.js'

@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  async list(@Auth() auth: AuthContext, @Query(new ZodPipe(paginationSchema)) q: { limit: number; before?: string }) {
    const [items, unread] = await Promise.all([
      this.notifications.list(auth.userId, q.limit, q.before),
      this.notifications.unreadCount(auth.userId),
    ])
    return { items, unread }
  }

  @Post('read-all')
  @HttpCode(200)
  async readAll(@Auth() auth: AuthContext) {
    return { updated: await this.notifications.markAllRead(auth.userId) }
  }

  @Post(':id/read')
  @HttpCode(204)
  async read(@Auth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string) {
    await this.notifications.markRead(auth.userId, id)
  }
}
