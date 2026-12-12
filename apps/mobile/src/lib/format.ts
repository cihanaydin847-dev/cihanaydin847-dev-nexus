export { formatAkce } from '@hanedan/shared'

const dateFmt = new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' })
const dateTimeFmt = new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

export const formatDate = (iso: string) => dateFmt.format(new Date(iso))
export const formatDateTime = (iso: string) => dateTimeFmt.format(new Date(iso))

export function formatRelative(iso: string, now = Date.now()) {
  const s = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 1000))
  if (s < 60) return 'az önce'
  const m = Math.floor(s / 60)
  if (m < 60) return `${m} dk önce`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h} sa önce`
  const d = Math.floor(h / 24)
  if (d < 7) return `${d} gün önce`
  return formatDate(iso)
}

/** Kalan süre: "12 gün 4 sa" / "3 sa 20 dk" / "15 dk" */
export function formatRemaining(ms: number) {
  if (ms <= 0) return 'Süre doldu'
  const totalMin = Math.floor(ms / 60_000)
  const d = Math.floor(totalMin / 1440)
  const h = Math.floor((totalMin % 1440) / 60)
  const m = totalMin % 60
  if (d > 0) return `${d} gün ${h} sa`
  if (h > 0) return `${h} sa ${m} dk`
  return `${m} dk`
}

export function signedAkce(amount: string, format: (a: string) => string) {
  return amount.startsWith('-') ? format(amount) : `+${format(amount)}`
}

/** Kullanıcının yazdığı tutar ("1.500" → 1500). Geçersizse null. */
export function parseAmount(v: string): number | null {
  const t = v.replace(/\./g, '').trim()
  if (!/^\d{1,15}$/.test(t)) return null
  return Number(t)
}

/** Yüzde girişini baz puana çevirir ("7,5" → 750). Geçersizse null. */
export function parsePercent(v: string): number | null {
  const t = v.replace(',', '.').trim()
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(t)) return null
  return Math.round(Number(t) * 100)
}
