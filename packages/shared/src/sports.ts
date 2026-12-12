// SPOR — kulüpler (başkan, yönetim kurulu, kadro), transferler, sponsorluk, taraftar, ligler, maç sonuçları,
// şampiyonluklar ve prestij.
// Kurallar: sporcular ve yöneticiler gerçek oyunculardır; kadro otomatik NPC sporcularla doldurulmaz. Eksik kadro ve boş
// pozisyonlar açıkça gösterilir ve maç gücünü düşürür; hiç sporcusu olmayan kulüp maçı hükmen kaybeder.
// Maç sonucu sunucuda, açık bir güç formülü ve kriptografik rastgelelikle hesaplanır.
import { z } from 'zod'
import { idempotencyKeySchema } from './dynasty.js'

export const SPORTS = ['FOOTBALL', 'BASKETBALL', 'VOLLEYBALL', 'MOTORSPORT'] as const
export type Sport = (typeof SPORTS)[number]
export const SPORT_INFO: Record<Sport, { name: string; icon: string; squad: number; leagueName: string; scoreUnit: string }> = {
  FOOTBALL: { name: 'Futbol', icon: 'soccer', squad: 11, leagueName: 'Futbol Ligi', scoreUnit: 'gol' },
  BASKETBALL: { name: 'Basketbol', icon: 'basketball', squad: 5, leagueName: 'Basketbol Ligi', scoreUnit: 'sayı' },
  VOLLEYBALL: { name: 'Voleybol', icon: 'volleyball', squad: 6, leagueName: 'Voleybol Ligi', scoreUnit: 'set' },
  MOTORSPORT: { name: 'Motor sporları', icon: 'go-kart-track', squad: 2, leagueName: 'Motor Sporları Şampiyonası', scoreUnit: 'puan' },
}

export const CLUB_FOUNDING_FEE = 1_500
export const CLUB_MIN_BUDGET = 500
export const MAX_CLUBS_AS_PRESIDENT = 1
export const MAX_BOARD_MEMBERS = 4
/** Kadro üst sınırı: hedef kadronun iki katı (yedekler) */
export const squadMax = (sport: Sport) => SPORT_INFO[sport].squad * 2

export const ATHLETE_START_FORM = 50
export const TRAIN_GAIN = 2
export const TRAIN_COOLDOWN_HOURS = 20
/** Her maç günü tüm sporcuların formu 1 düşer (antrenman yapılmazsa form erir) */
export const DAILY_FORM_DECAY = 1
export const ATHLETE_CONTRACT_MIN_DAYS = 7
export const ATHLETE_CONTRACT_MAX_DAYS = 60
export const TRANSFER_OFFER_TTL_DAYS = 3
export const TRANSFER_FEE_MAX = 10_000_000
export const SPONSOR_MIN = 100
export const SPONSOR_MAX_DAYS = 30
export const PRESTIGE_WIN = 3
export const PRESTIGE_DRAW = 1
export const PRESTIGE_LOSS = -1
export const CHAMPION_PRESTIGE = 20
/** Maç günleri arası süre */
export const MATCHDAY_INTERVAL_HOURS = 24
export const POINTS = { WIN: 3, DRAW: 1, LOSS: 0 } as const

export const SPORTS_ROLES = ['PRESIDENT', 'BOARD', 'ATHLETE'] as const
export type SportsRole = (typeof SPORTS_ROLES)[number]
export const SPORTS_ROLE_INFO: Record<SportsRole, string> = { PRESIDENT: 'Kulüp başkanı', BOARD: 'Yönetim kurulu üyesi', ATHLETE: 'Sporcu' }

export const TRANSFER_STATUS_INFO = {
  PROPOSED: 'Yanıt bekliyor',
  COMPLETED: 'Tamamlandı',
  DECLINED: 'Reddedildi',
  CANCELLED: 'Geri çekildi',
  EXPIRED: 'Süresi doldu',
} as const
export type TransferStatus = keyof typeof TRANSFER_STATUS_INFO

/**
 * Kulüp gücü (0–120 arası), açık formül:
 *   kadro ortalaması = en iyi N sporcunun form toplamı / N  (N = hedef kadro; boş pozisyon 0 sayılır)
 *   taraftar katkısı = min(10, 2 × √taraftar)
 *   prestij katkısı  = min(10, prestij / 10)
 * Eksik kadro gücü doğrudan düşürür; hiç sporcu yoksa güç 0'dır (maç hükmen kaybedilir).
 */
export function clubStrength(sport: Sport, forms: number[], fans: number, prestige: number) {
  const n = SPORT_INFO[sport].squad
  const top = [...forms].sort((a, b) => b - a).slice(0, n)
  if (!top.length) return 0
  const base = top.reduce((s, f) => s + f, 0) / n
  const fanBonus = Math.min(10, 2 * Math.sqrt(Math.max(0, fans)))
  const prestigeBonus = Math.min(10, Math.max(0, prestige) / 10)
  return Math.round((base + fanBonus + prestigeBonus) * 10) / 10
}

export const HOME_ADVANTAGE = 3

/**
 * Maç simülasyonu. `rand` [0,1) aralığında sayı üretir (sunucuda kriptografik). Ev sahibine +3 güç.
 * Güç payı p = ev / (ev + deplasman). Spor dalına göre skor:
 *   Futbol: her takıma 10 pozisyon, gol olasılığı 0,25 × 2 × kendi payı
 *   Basketbol: 50 hücum, 2 sayılık atış olasılığı 0,35 + 0,3 × kendi payı; beraberlikte uzatma (güçlü olan daha olası)
 *   Voleybol: 5 setlik maç, her seti kazanma olasılığı = kendi payı; 3 set alan kazanır
 *   Motor sporları: iki yarış; her yarışta kazanan 25, diğeri 18 puan alır
 */
export function simulateMatch(sport: Sport, home: number, away: number, rand: () => number) {
  const h = home + HOME_ADVANTAGE
  const pa = h + away > 0 ? h / (h + away) : 0.5
  const pb = 1 - pa
  const count = (n: number, p: number) => Array.from({ length: n }).reduce<number>((s) => s + (rand() < p ? 1 : 0), 0)
  switch (sport) {
    case 'FOOTBALL':
      return { home: count(10, 0.5 * pa), away: count(10, 0.5 * pb) }
    case 'BASKETBALL': {
      let a = 2 * count(50, 0.35 + 0.3 * pa)
      let b = 2 * count(50, 0.35 + 0.3 * pb)
      while (a === b) {
        a += 2 * count(5, 0.35 + 0.3 * pa)
        b += 2 * count(5, 0.35 + 0.3 * pb)
      }
      return { home: a, away: b }
    }
    case 'VOLLEYBALL': {
      let a = 0
      let b = 0
      while (a < 3 && b < 3) {
        if (rand() < pa) a++
        else b++
      }
      return { home: a, away: b }
    }
    case 'MOTORSPORT': {
      let a = 0
      let b = 0
      for (let r = 0; r < 2; r++) {
        if (rand() < pa) {
          a += 25
          b += 18
        } else {
          a += 18
          b += 25
        }
      }
      return { home: a, away: b }
    }
  }
}

/** Hükmen sonuç: sporcusu olmayan taraf kaybeder (ikisi de yoksa maç oynanmaz). */
export function forfeitScore(sport: Sport, homeForfeits: boolean) {
  const win = { FOOTBALL: 3, BASKETBALL: 20, VOLLEYBALL: 3, MOTORSPORT: 50 }[sport]
  return homeForfeits ? { home: 0, away: win } : { home: win, away: 0 }
}

/**
 * Tek devreli lig eşleşmesi (çember yöntemi). `ids` kayıt sırasına göre kulüpler, `round` 0'dan başlayan hafta.
 * Tek sayıda kulüpte her hafta bir kulüp bay geçer. Tüm eşleşmeler bitince ev/deplasman yer değiştirerek tekrar başlar.
 */
export function roundPairings(ids: string[], round: number): Array<[string, string]> {
  if (ids.length < 2) return []
  const list: Array<string | null> = ids.length % 2 ? [...ids, null] : [...ids]
  const n = list.length
  const rounds = n - 1
  const r = round % rounds
  const swap = Math.floor(round / rounds) % 2 === 1
  const fixed = list[0]!
  const rest = list.slice(1)
  const rotated = rest.slice(rest.length - r).concat(rest.slice(0, rest.length - r))
  const arr = [fixed, ...rotated]
  const out: Array<[string, string]> = []
  for (let i = 0; i < n / 2; i++) {
    const a = arr[i]
    const b = arr[n - 1 - i]
    if (a == null || b == null) continue
    const homeFirst = (i + r) % 2 === 0
    const pair: [string, string] = homeFirst ? [a, b] : [b, a]
    out.push(swap ? [pair[1], pair[0]] : pair)
  }
  return out
}

export function matchPoints(own: number, other: number) {
  return own > other ? POINTS.WIN : own === other ? POINTS.DRAW : POINTS.LOSS
}

// ----------------------------------------------------------------------------
// Doğrulama şemaları
// ----------------------------------------------------------------------------

const money = (max: number, label = 'Tutar', min = 1) =>
  z
    .number({ error: `${label} gerekli` })
    .int(`${label} tam sayı olmalı`)
    .min(min, `${label} en az ${min} ak olmalı`)
    .max(max, `${label} en fazla ${max.toLocaleString('tr-TR')} ak olabilir`)
const playerNameRef = z.string({ error: 'Oyuncu adı gerekli' }).trim().min(3, 'Oyuncu adı girin').max(32)

export const clubNameSchema = z
  .string({ error: 'Kulüp adı gerekli' })
  .trim()
  .transform((v) => v.replace(/\s+/g, ' '))
  .pipe(
    z
      .string()
      .min(3, 'Kulüp adı en az 3 karakter olmalı')
      .max(40, 'Kulüp adı en fazla 40 karakter olabilir')
      .regex(/^[A-Za-z0-9ÇĞİÖŞÜçğıöşüÂâÎîÛû'&.\- ]+$/, 'Kulüp adında harf, rakam, boşluk ve . - & \' kullanılabilir'),
  )

export const foundClubSchema = z.object({
  name: clubNameSchema,
  sport: z.enum(SPORTS, { error: 'Spor dalı seçin' }),
  description: z.string().trim().max(500, 'Tanıtım en fazla 500 karakter olabilir').optional().default(''),
  budget: money(1_000_000_000, 'Bütçe').min(CLUB_MIN_BUDGET, `Bütçe en az ${CLUB_MIN_BUDGET.toLocaleString('tr-TR')} ak olmalı`),
  idempotencyKey: idempotencyKeySchema,
})
export type FoundClubInput = z.input<typeof foundClubSchema>
export const updateClubSchema = z.object({ description: z.string().trim().max(500, 'Tanıtım en fazla 500 karakter olabilir') })
export const clubDepositSchema = z.object({ amount: money(1_000_000_000), idempotencyKey: idempotencyKeySchema })
export const boardInviteSchema = z.object({ username: playerNameRef })

export const transferOfferSchema = z.object({
  username: playerNameRef,
  /** Sporcuya imza ücreti (kulüp bütçesinden, gelir vergisi kesilir) */
  signingFee: money(TRANSFER_FEE_MAX, 'İmza ücreti', 0),
  /** Sporcu başka kulüpteyse o kulübe bonservis bedeli */
  transferFee: money(TRANSFER_FEE_MAX, 'Bonservis bedeli', 0).optional().default(0),
  contractDays: z.number({ error: 'Sözleşme süresi gerekli' }).int().min(ATHLETE_CONTRACT_MIN_DAYS, `En az ${ATHLETE_CONTRACT_MIN_DAYS} gün`).max(ATHLETE_CONTRACT_MAX_DAYS, `En fazla ${ATHLETE_CONTRACT_MAX_DAYS} gün`),
  note: z.string().trim().max(280, 'Not en fazla 280 karakter olabilir').optional().default(''),
})
export type TransferOfferInput = z.input<typeof transferOfferSchema>

export const sponsorSchema = z.object({
  companyId: z.uuid('Şirket seçin'),
  amount: money(1_000_000_000, 'Sponsorluk bedeli').min(SPONSOR_MIN, `Sponsorluk bedeli en az ${SPONSOR_MIN} ak olmalı`),
  days: z.number({ error: 'Gün sayısı gerekli' }).int().min(1, 'En az 1 gün').max(SPONSOR_MAX_DAYS, `En fazla ${SPONSOR_MAX_DAYS} gün`),
  label: z.string({ error: 'Sponsor yazısı gerekli' }).trim().min(3, 'Sponsor yazısı en az 3 karakter').max(40, 'Sponsor yazısı en fazla 40 karakter'),
  idempotencyKey: idempotencyKeySchema,
})
export type SponsorInput = z.input<typeof sponsorSchema>

// ----------------------------------------------------------------------------
// API veri tipleri
// ----------------------------------------------------------------------------

type PlayerRef = { id: string; username: string; avatar: number }

export interface ClubBriefDto {
  id: string
  name: string
  sport: Sport
  status: 'ACTIVE' | 'DISSOLVED'
  president: PlayerRef | null
  athletes: number
  squadTarget: number
  fans: number
  prestige: number
  championships: number
  strength: number
  createdAt: string
}

export interface AthleteDto {
  player: PlayerRef
  form: number
  contractEndsAt: string | null
  canTrainAt: string | null
  joinedAt: string
}

export interface SponsorshipDto {
  id: string
  company: { id: string; name: string }
  label: string
  amount: string
  endsAt: string
}

export interface ClubDto extends ClubBriefDto {
  description: string
  board: Array<{ player: PlayerRef; status: 'INVITED' | 'ACTIVE' }>
  squad: AthleteDto[]
  /** Hedef kadroda boş kalan pozisyon sayısı (sahte sporcuyla doldurulmaz) */
  emptySlots: number
  sponsors: SponsorshipDto[]
  league: { id: string; name: string; position: number | null; points: number } | null
  recentMatches: MatchDto[]
  budget: { number: string; balance: string } | null
  viewer: {
    role: SportsRole | null
    invitedToBoard: boolean
    isFan: boolean
    canManage: boolean
    isPresident: boolean
    fanOfOtherClub: { id: string; name: string } | null
  }
}

export interface TransferDto {
  id: string
  club: { id: string; name: string; sport: Sport }
  fromClub: { id: string; name: string } | null
  player: PlayerRef
  signingFee: string
  transferFee: string
  contractDays: number
  note: string
  status: TransferStatus
  playerAccepted: boolean
  sellerAccepted: boolean
  expiresAt: string
  createdAt: string
  closedAt: string | null
  viewer: { canAcceptAsPlayer: boolean; canAcceptAsSeller: boolean; canCancel: boolean; canDecline: boolean }
}

export interface StandingDto {
  club: { id: string; name: string }
  played: number
  won: number
  drawn: number
  lost: number
  goalsFor: number
  goalsAgainst: number
  points: number
}

export interface MatchDto {
  id: string
  round: number
  home: { id: string; name: string }
  away: { id: string; name: string }
  homeScore: number
  awayScore: number
  homeStrength: number
  awayStrength: number
  forfeit: boolean
  playedAt: string
}

export interface LeagueBriefDto {
  id: string
  sport: Sport
  name: string
  status: 'OPEN' | 'FINISHED'
  round: number
  clubs: number
  nextMatchdayAt: string | null
  champion: { id: string; name: string } | null
}

export interface LeagueDto extends LeagueBriefDto {
  seasonNumber: number
  standings: StandingDto[]
  matches: MatchDto[]
  viewer: { registrableClubs: Array<{ id: string; name: string }> }
}

export interface MySportsDto {
  clubs: Array<ClubBriefDto & { role: SportsRole }>
  boardInvites: ClubBriefDto[]
  transfers: TransferDto[]
  fanOf: ClubBriefDto[]
}
