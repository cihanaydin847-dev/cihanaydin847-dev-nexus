import { Logger } from '@nestjs/common'
import { createApp } from './bootstrap.js'
import { loadEnv } from './config/env.js'

const env = loadEnv()
const app = await createApp()
await app.listen(env.PORT, '0.0.0.0')
new Logger('Hanedan').log(`API hazır: http://localhost:${env.PORT} (${env.NODE_ENV})`)
