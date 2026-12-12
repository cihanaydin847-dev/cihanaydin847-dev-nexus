// Çift taraflı defterin veritabanı düzeyindeki garantileri. Uygulama kodu atlatılsa bile
// (ör. doğrudan SQL) para çoğaltılamaz, kaybolamaz, geçmiş değiştirilemez.
import type { INestApplication } from '@nestjs/common'
import { STARTING_GRANT } from '@hanedan/shared'
import { bootApp, registerCitizen } from './helpers.js'
import type { PrismaService } from '../src/core/prisma.service.js'
import { LedgerService } from '../src/economy/ledger.service.js'

let app: INestApplication
let prisma: PrismaService
let ledger: LedgerService

beforeAll(async () => {
  ;({ app, prisma } = await bootApp())
  ledger = app.get(LedgerService)
})
afterAll(async () => {
  await app.close()
})

async function accountOf(c: Awaited<ReturnType<typeof registerCitizen>>) {
  return prisma.account.findUniqueOrThrow({ where: { playerId_kind: { playerId: c.profile.id, kind: 'MAIN' } } })
}

describe('Defter bütünlüğü (veritabanı düzeyi)', () => {
  it('hesap bakiyesi doğrudan SQL ile değiştirilemez', async () => {
    const c = await registerCitizen(app)
    const a = await accountOf(c)
    await expect(prisma.$executeRaw`UPDATE accounts SET balance = 999999999 WHERE id = ${a.id}::uuid`).rejects.toThrow(/defter/i)
    await expect(
      prisma.$executeRaw`INSERT INTO accounts (id, owner_type, kind, name, balance) VALUES (gen_random_uuid(), 'SYSTEM', 'SYSTEM', 'Sahte', 5000)`,
    ).rejects.toThrow()
    expect((await accountOf(c)).balance).toBe(BigInt(STARTING_GRANT))
  })

  it('toplamı sıfır olmayan (para yaratan) işlem COMMIT anında reddedilir', async () => {
    const c = await registerCitizen(app)
    const a = await accountOf(c)
    await expect(
      prisma.$transaction(async (tx) => {
        const t = await tx.ledgerTransaction.create({ data: { type: 'TRANSFER', idempotencyKey: `hile-${a.id}`, description: 'hile' } })
        await tx.ledgerEntry.create({ data: { transactionId: t.id, accountId: a.id, amount: 5000n } })
      }),
    ).rejects.toThrow(/dengesiz/i)
    expect((await accountOf(c)).balance).toBe(BigInt(STARTING_GRANT))
  })

  it('oyuncu hesabı eksiye düşemez; başarısız işlem hiçbir hesabı değiştirmez', async () => {
    const a = await registerCitizen(app)
    const b = await registerCitizen(app)
    const [aa, bb] = [await accountOf(a), await accountOf(b)]
    await expect(
      prisma.$transaction((tx) =>
        ledger.post(tx, {
          type: 'TRANSFER',
          idempotencyKey: `asiri-${aa.id}`,
          description: 'bakiyeden fazla',
          lines: [
            { accountId: aa.id, amount: -BigInt(STARTING_GRANT + 1) },
            { accountId: bb.id, amount: BigInt(STARTING_GRANT + 1) },
          ],
        }),
      ),
    ).rejects.toMatchObject({ code: 'INSUFFICIENT_FUNDS' })
    expect((await accountOf(a)).balance).toBe(BigInt(STARTING_GRANT))
    expect((await accountOf(b)).balance).toBe(BigInt(STARTING_GRANT))
  })

  it('aynı idempotency anahtarıyla gelen işlem ikinci kez işlenmez', async () => {
    const a = await registerCitizen(app)
    const b = await registerCitizen(app)
    const [aa, bb] = [await accountOf(a), await accountOf(b)]
    const input = {
      type: 'TRANSFER' as const,
      idempotencyKey: `tekrar-${aa.id}`,
      description: 'deneme transferi',
      lines: [
        { accountId: aa.id, amount: -1000n },
        { accountId: bb.id, amount: 1000n },
      ],
    }
    const first = await prisma.$transaction((tx) => ledger.post(tx, input))
    const second = await prisma.$transaction((tx) => ledger.post(tx, input))
    expect(first.replayed).toBe(false)
    expect(second.replayed).toBe(true)
    expect(second.transaction.id).toBe(first.transaction.id)
    expect((await accountOf(a)).balance).toBe(BigInt(STARTING_GRANT - 1000))
    expect((await accountOf(b)).balance).toBe(BigInt(STARTING_GRANT + 1000))
    const e = await prisma.ledgerEntry.findFirstOrThrow({ where: { transactionId: first.transaction.id, accountId: bb.id } })
    expect(e.balanceAfter).toBe(BigInt(STARTING_GRANT + 1000))
  })

  it('aynı hesaptan eşzamanlı harcamalar bakiyeyi aşamaz (yarış koşulu)', async () => {
    const a = await registerCitizen(app)
    const b = await registerCitizen(app)
    const [aa, bb] = [await accountOf(a), await accountOf(b)]
    const spend = (i: number) =>
      prisma.$transaction((tx) =>
        ledger.post(tx, {
          type: 'TRANSFER',
          idempotencyKey: `yaris-${aa.id}-${i}`,
          description: 'eşzamanlı',
          lines: [
            { accountId: aa.id, amount: -3000n },
            { accountId: bb.id, amount: 3000n },
          ],
        }),
      )
    const results = await Promise.allSettled(Array.from({ length: 6 }, (_, i) => spend(i)))
    const ok = results.filter((r) => r.status === 'fulfilled').length
    expect(ok).toBe(3) // 10.000 / 3.000 = en fazla 3 başarılı harcama
    expect((await accountOf(a)).balance).toBe(BigInt(STARTING_GRANT - ok * 3000))
    expect((await accountOf(b)).balance).toBe(BigInt(STARTING_GRANT + ok * 3000))
  })

  it('defter kayıtları ve denetim kayıtları değiştirilemez, silinemez', async () => {
    await registerCitizen(app)
    await expect(prisma.$executeRaw`UPDATE ledger_entries SET amount = amount * 10`).rejects.toThrow(/değiştirilemez/)
    await expect(prisma.$executeRaw`DELETE FROM ledger_transactions`).rejects.toThrow(/değiştirilemez/)
    await expect(prisma.$executeRaw`TRUNCATE ledger_entries CASCADE`).rejects.toThrow(/değiştirilemez/)
    await expect(prisma.$executeRaw`DELETE FROM audit_logs`).rejects.toThrow(/değiştirilemez/)
  })

  it('tüm hesapların toplamı sıfırdır; her bakiye defter satırlarının toplamına eşittir', async () => {
    const h = await ledger.health()
    expect(h).toMatchObject({ totalBalance: '0', mismatchedAccounts: 0, unbalancedTransactions: 0, ok: true })
    const res = await (await registerCitizen(app)).client.get('/health')
    expect(res.body).toMatchObject({ status: 'ok', database: 'ok', redis: 'ok', ledger: 'ok' })
  })
})
