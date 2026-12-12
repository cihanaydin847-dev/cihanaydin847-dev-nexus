import { Controller, Get, Query } from '@nestjs/common'
import { paginationSchema } from '@hanedan/shared'
import { ZodPipe } from '../common/zod.pipe.js'
import { WorldService } from './world.service.js'

@Controller('world')
export class WorldController {
  constructor(private readonly world: WorldService) {}

  @Get('agenda')
  agenda(@Query(new ZodPipe(paginationSchema)) q: { limit: number; before?: string }) {
    return this.world.agenda(q.limit, q.before)
  }

  @Get('stats')
  stats() {
    return this.world.stats()
  }
}
