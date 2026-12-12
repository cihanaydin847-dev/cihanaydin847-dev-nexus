import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common'
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '../generated/prisma/client.js'
import { ENV, type Env } from '../config/env.js'

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleDestroy {
  constructor(@Inject(ENV) env: Env) {
    super({ adapter: new PrismaPg({ connectionString: env.DATABASE_URL, max: 20 }) })
  }

  async onModuleDestroy() {
    await this.$disconnect()
  }
}

/** Etkileşimli işlem (transaction) içindeki istemci tipi. */
export type Tx = Parameters<Parameters<PrismaService['$transaction']>[0]>[0]
