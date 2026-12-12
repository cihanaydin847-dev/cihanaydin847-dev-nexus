import 'reflect-metadata'
import { ConsoleLogger } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import type { NestExpressApplication } from '@nestjs/platform-express'
import helmet from 'helmet'
import { IoAdapter } from '@nestjs/platform-socket.io'
import type { ServerOptions } from 'socket.io'
import { AppModule } from './app.module.js'
import { loadEnv } from './config/env.js'
import { requestContext } from './common/request-context.middleware.js'

/** Uygulamayı oluşturur (sunucu ve testler aynı yapılandırmayı kullanır). */
export async function createApp() {
  const env = loadEnv()
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bodyParser: false,
    logger: new ConsoleLogger({
      prefix: 'Hanedan',
      json: env.NODE_ENV === 'production',
      logLevels: env.NODE_ENV === 'test' ? ['error', 'warn'] : ['log', 'error', 'warn'],
    }),
  })
  app.set('trust proxy', env.TRUST_PROXY)
  app.disable('x-powered-by')
  app.useBodyParser('json', { limit: '64kb' })
  app.use(helmet())
  app.use(requestContext)
  const origins = env.CORS_ORIGINS.split(',').map((o) => o.trim()).filter(Boolean)
  app.enableCors({
    origin: (origin, cb) => cb(null, !origin || origins.includes(origin)),
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'],
    allowedHeaders: ['Authorization', 'Content-Type', 'Idempotency-Key', 'X-Request-Id'],
    exposedHeaders: ['X-Request-Id', 'Retry-After'],
    maxAge: 600,
  })
  app.useWebSocketAdapter(new AppIoAdapter(app, origins))
  app.enableShutdownHooks()
  return app
}

/** Socket.IO sunucusu: HTTP ile aynı köken (CORS) kuralları */
class AppIoAdapter extends IoAdapter {
  constructor(
    app: NestExpressApplication,
    private readonly origins: string[],
  ) {
    super(app)
  }

  override createIOServer(port: number, options?: Partial<ServerOptions>) {
    return super.createIOServer(port, {
      ...options,
      path: options?.path ?? '/socket.io',
      cors: { origin: (origin: string | undefined, cb: (e: Error | null, ok?: boolean) => void) => cb(null, !origin || this.origins.includes(origin)) },
      pingInterval: 25_000,
      pingTimeout: 20_000,
    } as ServerOptions)
  }
}
