// Ortam değişkenlerini başlangıçta doğrular; eksik/yanlış yapılandırmada sunucu açılmaz.
import { z } from 'zod'

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  DATABASE_URL: z.string().url('DATABASE_URL geçerli bir bağlantı adresi olmalı'),
  REDIS_URL: z.string().url('REDIS_URL geçerli bir bağlantı adresi olmalı'),
  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET en az 32 karakter olmalı'),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).max(86_400).default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(180).default(30),
  CORS_ORIGINS: z.string().default(''),
  TRUST_PROXY: z.coerce.number().int().min(0).max(5).default(0),
  /** Genel istek sınırı (IP başına dakikada) */
  RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(10).default(120),
  /** Kimlik doğrulama uçları için sınır (IP başına dakikada) */
  AUTH_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).default(10),
})

export type Env = z.infer<typeof schema>

let cached: Env | null = null

export function loadEnv(): Env {
  if (cached) return cached
  try {
    process.loadEnvFile?.('.env')
  } catch {
    // .env dosyası zorunlu değil; ortam değişkenleri doğrudan verilebilir
  }
  const parsed = schema.safeParse(process.env)
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n')
    throw new Error(`Ortam değişkenleri geçersiz:\n${lines}\nAyrıntı için apps/api/.env.example dosyasına bakın.`)
  }
  cached = parsed.data
  return cached
}

export const ENV = Symbol('ENV')
