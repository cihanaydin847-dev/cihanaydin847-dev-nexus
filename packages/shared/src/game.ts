// HANEDAN ONLINE — oyun genelinde paylaşılan sabitler.
// Sunucu bu değerleri kaynak kabul eder; istemci yalnızca gösterim için kullanır.

export const GAME_NAME = 'HANEDAN ONLINE'
export const GAME_SLOGAN = 'Bir vatandaş olarak başla. Bir hanedan kur. Tarihe hükmet.'

/** Oyun para birimi. Tüm tutarlar tam sayı (bölünmez birim) olarak tutulur. */
export const CURRENCY = { name: 'Akçe', short: 'ak' } as const

/** Her yeni vatandaşa bir kez, eşit olarak verilen başlangıç sermayesi. */
export const STARTING_GRANT = 10_000

export const SEASON_LENGTH_DAYS = 30

export type SeasonPhaseId = 'kurulus' | 'yukselis' | 'guc' | 'mucadele' | 'final'

export const SEASON_PHASES: ReadonlyArray<{ id: SeasonPhaseId; name: string; fromDay: number; toDay: number; text: string }> = [
  { id: 'kurulus', name: 'Kuruluş', fromDay: 1, toDay: 7, text: 'Hanedanlar kurulur, vatandaşlar işe girer, ekonomik temeller atılır.' },
  { id: 'yukselis', name: 'Yükseliş', fromDay: 8, toDay: 14, text: 'Hanedanlar büyür, ittifaklar kurulur, şirketler gelişir.' },
  { id: 'guc', name: 'Güç ve Siyaset', fromDay: 15, toDay: 20, text: 'Seçim hazırlıkları, siyasi rekabet ve diplomasi yoğunlaşır.' },
  { id: 'mucadele', name: 'Büyük Mücadele', fromDay: 21, toDay: 29, text: 'Seçimler, ekonomik rekabet ve prestij yarışları.' },
  { id: 'final', name: 'Sezon Finali', fromDay: 30, toDay: 30, text: 'Sıralamalar kapanır, şampiyon belirlenir, tarih arşivi yazılır.' },
]

/** Sezonun kaçıncı günü olduğuna göre (1-30) aşamayı döndürür. */
export function seasonPhaseForDay(day: number) {
  const d = Math.min(Math.max(Math.floor(day), 1), SEASON_LENGTH_DAYS)
  return SEASON_PHASES.find((p) => d >= p.fromDay && d <= p.toDay)!
}

/** Sezon başlangıcından itibaren geçen gün (1'den başlar). */
export function seasonDay(startsAt: Date | string, now: Date = new Date()) {
  const ms = now.getTime() - new Date(startsAt).getTime()
  return Math.min(Math.max(Math.floor(ms / 86_400_000) + 1, 1), SEASON_LENGTH_DAYS)
}

/** 12.345 ak biçiminde gösterim (Türkçe binlik ayırıcı). */
export function formatAkce(amount: number | string | bigint | null | undefined) {
  if (amount === null || amount === undefined) return '—'
  const n = typeof amount === 'bigint' ? amount : BigInt(String(amount))
  const neg = n < 0n
  const s = (neg ? -n : n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')
  return `${neg ? '−' : ''}${s} ${CURRENCY.short}`
}

/** Profil fotoğrafı yükleme gelene kadar kullanılan hazır arma/avatar sayısı. */
export const AVATAR_COUNT = 12

/** Kullanıcı rolleri — yetkiler kademelidir. */
export const ROLES = ['PLAYER', 'MODERATOR', 'ADMIN', 'SUPERADMIN'] as const
export type Role = (typeof ROLES)[number]

/** Hangi geliştirme aşamasında hangi bölümün açılacağı (arayüzde dürüst bilgilendirme için). */
export const ROADMAP: Record<string, number> = {
  dynasty: 3,
  career: 4,
  banking: 5,
  companies: 6,
  realtime: 7,
  media: 8,
  sports: 8,
  politics: 9,
  justice: 10,
  diplomacy: 10,
  seasons: 11,
  admin: 12,
}
export const CURRENT_PHASE = 6
