// Veritabanı hatalarını anlamlı türlere ayırır (Prisma sürücü bağdaştırıcısı hataları sarar).

function collect(e: unknown, depth = 0): string[] {
  if (!e || typeof e !== 'object' || depth > 5) return []
  const o = e as Record<string, unknown>
  const out: string[] = []
  for (const k of ['code', 'originalCode', 'message', 'originalMessage', 'kind']) {
    if (typeof o[k] === 'string') out.push(o[k] as string)
  }
  for (const k of ['cause', 'meta']) out.push(...collect(o[k], depth + 1))
  return out
}

/** Benzersizlik ihlali (aynı kayıt zaten var). İsteğe bağlı olarak hangi alan olduğu aranır. */
export function isUniqueViolation(e: unknown, field?: string) {
  const bits = collect(e)
  const hit = bits.includes('P2002') || bits.includes('23505') || bits.some((b) => /unique constraint/i.test(b))
  if (!hit) return false
  if (!field) return true
  const meta = JSON.stringify((e as { meta?: unknown })?.meta ?? {}) + bits.join(' ')
  return meta.includes(field)
}

/** CHECK kısıtı ihlali (ör. bakiye eksiye düşüyor). */
export function isCheckViolation(e: unknown, constraint?: string) {
  const bits = collect(e)
  const hit = bits.includes('23514') || bits.some((b) => /check constraint/i.test(b))
  if (!hit) return false
  return constraint ? bits.some((b) => b.includes(constraint)) : true
}
