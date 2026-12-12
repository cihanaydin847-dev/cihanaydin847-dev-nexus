// Test veritabanını her çalıştırmada sıfırdan kurar: hanedan_test (geliştirme veritabanına dokunmaz).
import { execFileSync } from 'node:child_process'
import pg from 'pg'
import { Redis } from 'ioredis'

const BASE = process.env.TEST_DATABASE_ADMIN_URL ?? 'postgresql://hanedan:hanedan_yerel@localhost:55432/postgres'
const TEST_DB = 'hanedan_test'
export const TEST_DATABASE_URL = BASE.replace(/\/[^/]*$/, `/${TEST_DB}`)
export const TEST_REDIS_URL = process.env.TEST_REDIS_URL ?? 'redis://localhost:56379/1'

export default async function setup() {
  const admin = new pg.Client({ connectionString: BASE })
  await admin.connect()
  await admin.query(`DROP DATABASE IF EXISTS ${TEST_DB} WITH (FORCE)`)
  await admin.query(`CREATE DATABASE ${TEST_DB}`)
  await admin.end()
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
    env: { ...process.env, DATABASE_URL: TEST_DATABASE_URL },
    stdio: 'pipe',
  })
  const redis = new Redis(TEST_REDIS_URL)
  await redis.flushdb()
  await redis.quit()
}
