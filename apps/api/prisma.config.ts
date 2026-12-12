// Prisma 7 yapılandırması. DATABASE_URL ortam değişkeninden okunur (.env veya kabuk).
import { defineConfig, env } from 'prisma/config'

try {
  process.loadEnvFile?.('.env')
} catch {
  // .env yoksa ortam değişkenleri kullanılır
}

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: { url: env('DATABASE_URL') },
})
