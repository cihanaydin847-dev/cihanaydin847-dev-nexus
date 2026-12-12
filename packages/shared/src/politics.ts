// SİYASET — partiler, adaylık, seçimler (gizli oy), parlamento (kanun teklifi, oylama, güven oylaması, gensoru,
// meclis başkanlığı), hükümet (başbakan, bakanlar, devlet bütçesi, kamu ödemeleri, ihaleler), vali ve Merkez Bankası.
// Kurallar: bütün makamlar gerçek oyuncularla dolar; sahibi olmayan makam boş kalır. Seçim sonucu, makam ve yetkiler
// yalnızca sunucuda değişir. Bir oyuncu milletvekilliği dışında aynı anda yalnızca bir yürütme makamı tutabilir.
import { z } from 'zod'
import { idempotencyKeySchema } from './dynasty.js'
import { TAX_LIMITS, LOAN_MAX_RATE_BPS } from './banking.js'

const money = (max: number, label = 'Tutar', min = 1) =>
  z
    .number({ error: `${label} gerekli` })
    .int(`${label} tam sayı olmalı`)
    .min(min, `${label} en az ${min} ak olmalı`)
    .max(max, `${label} en fazla ${max.toLocaleString('tr-TR')} ak olabilir`)
const playerNameRef = z.string({ error: 'Oyuncu adı gerekli' }).trim().min(3, 'Oyuncu adı girin').max(32)
const uuidRef = (label: string) => z.uuid({ error: `${label} seçin` })

// -----------------------------------------------------------------------------
// Partiler
// -----------------------------------------------------------------------------

export const PARTY_FOUNDING_FEE = 2_000
export const PARTY_MAX_BOARD = 6
export const PARTY_JOIN_POLICIES = ['OPEN', 'APPROVAL'] as const
export type PartyJoinPolicy = (typeof PARTY_JOIN_POLICIES)[number]
export const PARTY_JOIN_POLICY_INFO: Record<PartyJoinPolicy, { name: string; text: string }> = {
  OPEN: { name: 'Serbest üyelik', text: 'Her vatandaş doğrudan üye olabilir.' },
  APPROVAL: { name: 'Onaylı üyelik', text: 'Başvurular genel başkan ya da yönetim kurulunca onaylanır.' },
}
export const PARTY_ROLES = ['CHAIR', 'BOARD', 'MEMBER'] as const
export type PartyRole = (typeof PARTY_ROLES)[number]
export const PARTY_ROLE_INFO: Record<PartyRole, string> = { CHAIR: 'Genel başkan', BOARD: 'Yönetim kurulu üyesi', MEMBER: 'Üye' }
export const PARTY_COLORS = ['#C0392B', '#2E86C1', '#27AE60', '#D4AC0D', '#8E44AD', '#E67E22', '#16A085', '#7F8C8D'] as const

const partyNameSchema = z
  .string({ error: 'Parti adı gerekli' })
  .trim()
  .transform((v) => v.replace(/\s+/g, ' '))
  .pipe(
    z
      .string()
      .min(3, 'Parti adı en az 3 karakter olmalı')
      .max(40, 'Parti adı en fazla 40 karakter olabilir')
      .regex(/^[A-Za-z0-9ÇĞİÖŞÜçğıöşüÂâÎîÛû'&.\- ]+$/, 'Parti adında harf, rakam, boşluk ve . - & \' kullanılabilir'),
  )
const abbreviationSchema = z
  .string({ error: 'Kısaltma gerekli' })
  .trim()
  .transform((v) => v.toLocaleUpperCase('tr-TR'))
  .pipe(z.string().regex(/^[A-ZÇĞİÖŞÜ]{2,6}$/, 'Kısaltma 2–6 harf olmalı'))
const longText = (label: string, max: number) => z.string().trim().max(max, `${label} en fazla ${max} karakter olabilir`)

export const foundPartySchema = z.object({
  name: partyNameSchema,
  abbreviation: abbreviationSchema,
  color: z.enum(PARTY_COLORS, { error: 'Renk seçin' }),
  ideology: longText('İdeoloji', 40).optional().default(''),
  charter: longText('Tüzük', 3000).optional().default(''),
  program: longText('Program', 3000).optional().default(''),
  joinPolicy: z.enum(PARTY_JOIN_POLICIES).optional().default('OPEN'),
  idempotencyKey: idempotencyKeySchema,
})
export type FoundPartyInput = z.input<typeof foundPartySchema>
export const updatePartySchema = z.object({
  ideology: longText('İdeoloji', 40).optional(),
  charter: longText('Tüzük', 3000).optional(),
  program: longText('Program', 3000).optional(),
  joinPolicy: z.enum(PARTY_JOIN_POLICIES).optional(),
})
export type UpdatePartyInput = z.infer<typeof updatePartySchema>
export const partyRoleSchema = z.object({ role: z.enum(['BOARD', 'MEMBER'], { error: 'Görev seçin' }) })
export const partyMoneySchema = z.object({ amount: money(1_000_000_000), idempotencyKey: idempotencyKeySchema })
export const partyPayoutSchema = z.object({ username: playerNameRef, amount: money(1_000_000_000), note: longText('Not', 140).optional().default(''), idempotencyKey: idempotencyKeySchema })
export const partyHandoverSchema = z.object({ playerId: uuidRef('Yeni genel başkanı') })

// -----------------------------------------------------------------------------
// Makamlar
// -----------------------------------------------------------------------------

export const OFFICES = [
  'MP',
  'SPEAKER',
  'PRIME_MINISTER',
  'MINISTER_ECONOMY',
  'MINISTER_MEDIA',
  'MINISTER_SPORTS',
  'MINISTER_PUBLIC_WORKS',
  'GOVERNOR',
  'CENTRAL_BANK_GOVERNOR',
] as const
export type Office = (typeof OFFICES)[number]
export const MINISTRIES = ['MINISTER_ECONOMY', 'MINISTER_MEDIA', 'MINISTER_SPORTS', 'MINISTER_PUBLIC_WORKS'] as const
export type MinistryOffice = (typeof MINISTRIES)[number]
export const OFFICE_INFO: Record<Office, { name: string; icon: string; method: string; term: string; powers: string[] }> = {
  MP: {
    name: 'Milletvekili',
    icon: 'account-tie-outline',
    method: 'Genel seçimde parti listelerinden D’Hondt yöntemiyle',
    term: 'Bir sonraki genel seçim sonucuna kadar',
    powers: ['Kanun teklifi verir (aynı anda en fazla 2)', 'Kanun, bütçe, güven ve gensoru oylamalarında oy kullanır'],
  },
  SPEAKER: {
    name: 'Meclis Başkanı',
    icon: 'gavel',
    method: 'Milletvekilleri arasından meclis oylamasıyla (salt çoğunluk)',
    term: 'Yeni meclis seçilene ya da gensoruyla düşürülene kadar',
    powers: ['Oy verilmemiş genel kanun tekliflerini gündemden çıkarır (gerekçe herkese açık)', 'Meclis raporu yayımlar'],
  },
  PRIME_MINISTER: {
    name: 'Hükümet Başkanı',
    icon: 'account-star-outline',
    method: 'Milletvekilleri arasından güven oylamasıyla (salt çoğunluk)',
    term: 'Yeni meclis seçilene ya da gensoruyla düşürülene kadar',
    powers: ['Bakanları atar ve görevden alır', 'Devlet bütçesini meclise sunar', 'Yönetim raporu yayımlar'],
  },
  MINISTER_ECONOMY: {
    name: 'Ekonomi Bakanı',
    icon: 'finance',
    method: 'Hükümet Başkanı atar',
    term: 'Hükümet düşene, görevden alınana ya da gensoruya kadar',
    powers: ['Bakanlık bütçesinden oyunculara ve şirketlere kamu desteği öder', 'Ekonomi raporu yayımlar'],
  },
  MINISTER_MEDIA: {
    name: 'Medya Bakanı',
    icon: 'newspaper-variant-outline',
    method: 'Hükümet Başkanı atar',
    term: 'Hükümet düşene, görevden alınana ya da gensoruya kadar',
    powers: ['Bakanlık bütçesinden yayın kuruluşlarına destek öder', 'Rapor yayımlar'],
  },
  MINISTER_SPORTS: {
    name: 'Spor Bakanı',
    icon: 'trophy-outline',
    method: 'Hükümet Başkanı atar',
    term: 'Hükümet düşene, görevden alınana ya da gensoruya kadar',
    powers: ['Bakanlık bütçesinden spor kulüplerine destek öder', 'Rapor yayımlar'],
  },
  MINISTER_PUBLIC_WORKS: {
    name: 'Bayındırlık Bakanı',
    icon: 'crane',
    method: 'Hükümet Başkanı atar',
    term: 'Hükümet düşene, görevden alınana ya da gensoruya kadar',
    powers: ['Devlet ihalesi açar; ihale en düşük teklif veren şirkete otomatik verilir', 'Rapor yayımlar'],
  },
  GOVERNOR: {
    name: 'Şehir Valisi',
    icon: 'city-variant-outline',
    method: 'Genel seçimde doğrudan halk oyuyla',
    term: 'Bir sonraki genel seçim sonucuna kadar',
    powers: ['Şehir bütçesinden vatandaşlara sosyal yardım öder', 'Valilik duyurusu (rapor) yayımlar'],
  },
  CENTRAL_BANK_GOVERNOR: {
    name: 'Merkez Bankası Başkanı',
    icon: 'bank-outline',
    method: 'Genel seçimde doğrudan halk oyuyla (adaylar partisiz olmalı)',
    term: 'Bir sonraki genel seçim sonucuna kadar',
    powers: [
      `Faiz politikası: yeni kredilerde azami toplam faizi belirler (yasal sınır %${LOAN_MAX_RATE_BPS / 100})`,
      'Ekonomi raporu ve para politikası önerisi yayımlar',
      'Para basamaz, hesaplara müdahale edemez',
    ],
  },
}
export const MINISTRY_TARGETS: Record<MinistryOffice | 'GOVERNOR', Array<'PLAYER' | 'COMPANY' | 'OUTLET' | 'CLUB'>> = {
  MINISTER_ECONOMY: ['PLAYER', 'COMPANY'],
  MINISTER_MEDIA: ['OUTLET'],
  MINISTER_SPORTS: ['CLUB'],
  MINISTER_PUBLIC_WORKS: [],
  GOVERNOR: ['PLAYER'],
}
/** Bütçe sahibi makamlar (her birinin ayrı bir devlet hesabı vardır) */
export const BUDGET_HOLDERS = ['MINISTER_ECONOMY', 'MINISTER_MEDIA', 'MINISTER_SPORTS', 'MINISTER_PUBLIC_WORKS', 'GOVERNOR'] as const
export type BudgetHolder = (typeof BUDGET_HOLDERS)[number]
export const budgetSystemCode = (h: BudgetHolder) => `BUDGET_${h}`
/** Gelecek aşamada açılacak makamlar (uygulamada açıkça işaretlenir) */
export const LATER_OFFICES = [{ name: 'Yargı Konseyi Başkanı', icon: 'scale-balance', phase: 10 }] as const

export const OFFICE_END_REASONS = { ELECTION: 'Yeni seçim', CENSURE: 'Gensoru', RESIGNED: 'İstifa', DISMISSED: 'Görevden alındı', CABINET_FELL: 'Hükümet düştü' } as const
export type OfficeEndReason = keyof typeof OFFICE_END_REASONS

// -----------------------------------------------------------------------------
// Seçimler
// -----------------------------------------------------------------------------

export const ELECTION_KINDS = ['PARLIAMENT', 'GOVERNOR', 'CENTRAL_BANK'] as const
export type ElectionKind = (typeof ELECTION_KINDS)[number]
export const ELECTION_KIND_INFO: Record<ElectionKind, { name: string; office: Office; text: string }> = {
  PARLIAMENT: { name: 'Milletvekili genel seçimi', office: 'MP', text: 'Partiye oy verilir; sandalyeler D’Hondt yöntemiyle parti listelerindeki sıraya göre dağıtılır.' },
  GOVERNOR: { name: 'Valilik seçimi', office: 'GOVERNOR', text: 'Adaya oy verilir; en çok oyu alan kazanır.' },
  CENTRAL_BANK: { name: 'Merkez Bankası Başkanlığı seçimi', office: 'CENTRAL_BANK_GOVERNOR', text: 'Adaya oy verilir; adaylar bir partiye üye olamaz. En çok oyu alan kazanır.' },
}
export const PARLIAMENT_SEATS = 15
export const CANDIDACY_FEE = 100
/** Seçim takvimi (sezon günleri): adaylık 15–20, oy verme 21–23, sonuç 24. günün başında */
export const ELECTION_CALENDAR = { candidacyFromDay: 15, votingFromDay: 21, votingToDay: 24 } as const
/** Oy ve adaylık için vatandaşlığın oy verme başlamadan en az bu kadar önce alınmış olması gerekir (çoklu hesaba karşı) */
export const VOTER_MIN_CITIZEN_HOURS = 24
export const PLATFORM_MAX = 500

export function electionSchedule(seasonStartsAt: Date) {
  const at = (day: number) => new Date(seasonStartsAt.getTime() + (day - 1) * 86_400_000)
  return {
    candidacyOpensAt: at(ELECTION_CALENDAR.candidacyFromDay),
    votingOpensAt: at(ELECTION_CALENDAR.votingFromDay),
    votingClosesAt: at(ELECTION_CALENDAR.votingToDay),
  }
}

export const ELECTION_PHASES = ['SCHEDULED', 'CANDIDACY', 'VOTING', 'COUNTING', 'COUNTED'] as const
export type ElectionPhase = (typeof ELECTION_PHASES)[number]
export const ELECTION_PHASE_INFO: Record<ElectionPhase, string> = {
  SCHEDULED: 'Planlandı',
  CANDIDACY: 'Adaylık başvuruları',
  VOTING: 'Oy verme sürüyor',
  COUNTING: 'Oylar sayılıyor',
  COUNTED: 'Sonuçlandı',
}
export function electionPhase(e: { candidacyOpensAt: Date; votingOpensAt: Date; votingClosesAt: Date; countedAt: Date | null }, now = new Date()): ElectionPhase {
  if (e.countedAt) return 'COUNTED'
  if (now < e.candidacyOpensAt) return 'SCHEDULED'
  if (now < e.votingOpensAt) return 'CANDIDACY'
  if (now < e.votingClosesAt) return 'VOTING'
  return 'COUNTING'
}

/**
 * D'Hondt sandalye dağılımı, liste uzunluğu sınırlı: bir parti listesindeki aday sayısından fazla sandalye alamaz;
 * aday kalmayınca sıradaki en yüksek bölüme geçilir. Toplam aday sayısı sandalyeden azsa kalan sandalyeler boş kalır.
 * Eşit bölümde daha çok toplam oyu olan, o da eşitse girdi sırasında önce gelen parti kazanır.
 */
export function dhondt(parties: Array<{ id: string; votes: number; cap: number }>, seats: number): Map<string, number> {
  const out = new Map(parties.map((p) => [p.id, 0]))
  for (let s = 0; s < seats; s++) {
    let best: { id: string; q: number; votes: number } | null = null
    for (const p of parties) {
      const won = out.get(p.id)!
      if (p.votes <= 0 || won >= p.cap) continue
      const q = p.votes / (won + 1)
      if (!best || q > best.q || (q === best.q && p.votes > best.votes)) best = { id: p.id, q, votes: p.votes }
    }
    if (!best) break
    out.set(best.id, out.get(best.id)! + 1)
  }
  return out
}

export const candidacySchema = z.object({
  platform: longText('Seçim vaatleri', PLATFORM_MAX).optional().default(''),
  idempotencyKey: idempotencyKeySchema,
})
export const listOrderSchema = z.object({ candidateIds: z.array(z.uuid()).min(1).max(50) })
/** Meclis seçiminde partiye, diğerlerinde adaya oy verilir */
export const ballotSchema = z.object({ partyId: z.uuid().optional(), candidateId: z.uuid().optional() }).refine((v) => !!v.partyId !== !!v.candidateId, 'Bir seçenek işaretleyin')
export const endorseSchema = z.object({
  outletId: uuidRef('Yayın kuruluşu'),
  partyId: z.uuid().optional(),
  candidateId: z.uuid().optional(),
  note: longText('Gerekçe', 280).optional().default(''),
}).refine((v) => !!v.partyId !== !!v.candidateId, 'Desteklenecek parti ya da adayı seçin')

// -----------------------------------------------------------------------------
// Parlamento
// -----------------------------------------------------------------------------

export const LAW_KINDS = ['GENERAL', 'TAX', 'BUDGET', 'CONFIDENCE', 'CENSURE', 'SPEAKER'] as const
export type LawKind = (typeof LAW_KINDS)[number]
export const LAW_KIND_INFO: Record<LawKind, { name: string; text: string; icon: string }> = {
  GENERAL: { name: 'Kanun teklifi', text: 'Metin kanunu. Kabul edilirse yürürlükteki kanunlar arasına girer ve dünya tarihine yazılır.', icon: 'file-document-outline' },
  TAX: { name: 'Vergi kanunu', text: 'Transfer ve gelir vergisi oranlarını yasal sınırlar içinde değiştirir.', icon: 'percent-outline' },
  BUDGET: { name: 'Devlet bütçesi', text: 'Hazineden bakanlık ve valilik bütçelerine ödenek aktarır. Yalnızca Hükümet Başkanı sunar.', icon: 'cash-multiple' },
  CONFIDENCE: { name: 'Güven oylaması', text: 'Bir milletvekilini Hükümet Başkanı yapar. Makam boşken sunulabilir.', icon: 'account-check-outline' },
  CENSURE: { name: 'Gensoru', text: 'Bir makam sahibini görevden düşürür. Hükümet Başkanı düşerse bütün bakanlar da düşer.', icon: 'account-remove-outline' },
  SPEAKER: { name: 'Meclis Başkanı seçimi', text: 'Bir milletvekilini Meclis Başkanı yapar. Makam boşken sunulabilir.', icon: 'gavel' },
}
export const LAW_STATUS_INFO = { VOTING: 'Oylamada', PASSED: 'Kabul edildi', REJECTED: 'Reddedildi', WITHDRAWN: 'Geri çekildi', VOID: 'Düştü' } as const
export type LawStatus = keyof typeof LAW_STATUS_INFO
export const LAW_VOTE_CHOICES = ['YES', 'NO', 'ABSTAIN'] as const
export type LawVoteChoice = (typeof LAW_VOTE_CHOICES)[number]
export const LAW_VOTE_INFO: Record<LawVoteChoice, string> = { YES: 'Kabul', NO: 'Ret', ABSTAIN: 'Çekimser' }
export const LAW_VOTING_HOURS = 48
export const MAX_OPEN_LAWS_PER_MP = 2
/** Gensoruyla düşürülebilecek makamlar */
export const CENSURABLE_OFFICES = ['SPEAKER', 'PRIME_MINISTER', ...MINISTRIES] as const

/**
 * Salt çoğunluk: kabul oyu dolu sandalyelerin yarısından fazla olmalı. Sonuç belli olunca oylama erken biter.
 * Süre dolunca aynı kural uygulanır (çekimser ve kullanılmayan oy kabul sayılmaz).
 */
export function lawOutcome(t: { yes: number; no: number; abstain: number; seats: number; expired: boolean }): 'PASSED' | 'REJECTED' | null {
  if (t.seats <= 0) return t.expired ? 'REJECTED' : null
  if (t.yes * 2 > t.seats) return 'PASSED'
  const maxYes = t.seats - t.no - t.abstain
  if (maxYes * 2 <= t.seats || t.expired) return 'REJECTED'
  return null
}

const lawTitle = z.string({ error: 'Başlık gerekli' }).trim().min(5, 'Başlık en az 5 karakter olmalı').max(120, 'Başlık en fazla 120 karakter olabilir')
const lawBody = longText('Gerekçe', 3000)
export const budgetAllocationsSchema = z
  .object(Object.fromEntries(BUDGET_HOLDERS.map((h) => [h, money(100_000_000, OFFICE_INFO[h].name, 0).optional().default(0)])) as Record<BudgetHolder, z.ZodDefault<z.ZodOptional<z.ZodNumber>>>)
  .refine((v) => Object.values(v).some((n) => (n as number) > 0), 'En az bir kuruma ödenek yazın')
export const lawSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('GENERAL'), title: lawTitle, body: lawBody.min(20, 'Kanun metni en az 20 karakter olmalı') }),
  z.object({
    kind: z.literal('TAX'),
    title: lawTitle,
    body: lawBody.optional().default(''),
    transferTaxBps: z.number().int().min(TAX_LIMITS.transferTaxBps.min).max(TAX_LIMITS.transferTaxBps.max, `Transfer vergisi en fazla %${TAX_LIMITS.transferTaxBps.max / 100}`),
    incomeTaxBps: z.number().int().min(TAX_LIMITS.incomeTaxBps.min).max(TAX_LIMITS.incomeTaxBps.max, `Gelir vergisi en fazla %${TAX_LIMITS.incomeTaxBps.max / 100}`),
  }),
  z.object({ kind: z.literal('BUDGET'), title: lawTitle, body: lawBody.optional().default(''), allocations: budgetAllocationsSchema }),
  z.object({ kind: z.literal('CONFIDENCE'), title: lawTitle, body: lawBody.optional().default(''), playerId: uuidRef('Hükümet Başkanı adayını') }),
  z.object({ kind: z.literal('SPEAKER'), title: lawTitle, body: lawBody.optional().default(''), playerId: uuidRef('Meclis Başkanı adayını') }),
  z.object({ kind: z.literal('CENSURE'), title: lawTitle, body: lawBody.min(20, 'Gensoru gerekçesi en az 20 karakter olmalı'), office: z.enum(CENSURABLE_OFFICES, { error: 'Makam seçin' }) }),
])
export type LawInput = z.input<typeof lawSchema>
export const lawVoteSchema = z.object({ choice: z.enum(LAW_VOTE_CHOICES, { error: 'Oyunuzu seçin' }) })
export const lawRemoveSchema = z.object({ reason: z.string().trim().min(5, 'Gerekçe en az 5 karakter olmalı').max(280) })

// -----------------------------------------------------------------------------
// Hükümet: atama, bütçe, kamu ödemeleri, ihale, rapor, faiz politikası
// -----------------------------------------------------------------------------

export const appointSchema = z.object({ office: z.enum(MINISTRIES, { error: 'Bakanlık seçin' }), username: playerNameRef })
export const GRANT_MAX = 50_000
export const grantSchema = z.object({
  targetType: z.enum(['PLAYER', 'COMPANY', 'OUTLET', 'CLUB'], { error: 'Alıcı türü seçin' }),
  /** PLAYER: oyuncu adı · diğerleri: kimlik */
  target: z.string().trim().min(3, 'Alıcı seçin').max(64),
  amount: money(GRANT_MAX, 'Tutar'),
  purpose: z.string().trim().min(5, 'Amaç en az 5 karakter olmalı').max(140, 'Amaç en fazla 140 karakter olabilir'),
  idempotencyKey: idempotencyKeySchema,
})
export type GrantInput = z.input<typeof grantSchema>
export const TENDER_MIN_HOURS = 12
export const TENDER_MAX_HOURS = 72
export const tenderSchema = z.object({
  title: lawTitle,
  description: longText('Açıklama', 1000).optional().default(''),
  maxPrice: money(10_000_000, 'Azami bedel', 100),
  hours: z.number().int().min(TENDER_MIN_HOURS, `En az ${TENDER_MIN_HOURS} saat`).max(TENDER_MAX_HOURS, `En fazla ${TENDER_MAX_HOURS} saat`),
})
export const bidSchema = z.object({ companyId: uuidRef('Şirket'), price: money(10_000_000, 'Teklif') })
export const TENDER_STATUS_INFO = { OPEN: 'Teklif alıyor', AWARDED: 'Verildi', CANCELLED: 'Teklif gelmedi' } as const
export type TenderStatus = keyof typeof TENDER_STATUS_INFO
export const officeReportSchema = z.object({ title: lawTitle, body: z.string().trim().min(20, 'Rapor en az 20 karakter olmalı').max(3000) })
export const rateCapSchema = z.object({ maxLoanRateBps: z.number().int().min(0).max(LOAN_MAX_RATE_BPS, `En fazla %${LOAN_MAX_RATE_BPS / 100}`) })

// -----------------------------------------------------------------------------
// DTO'lar
// -----------------------------------------------------------------------------

export interface PlayerRef {
  id: string
  username: string
  avatar: number
}
export interface PartyBriefDto {
  id: string
  name: string
  abbreviation: string
  color: string
  ideology: string
  joinPolicy: PartyJoinPolicy
  chair: PlayerRef
  members: number
  seats: number
  createdAt: string
}
export interface PartyMemberDto {
  player: PlayerRef
  role: PartyRole
  status: 'PENDING' | 'ACTIVE'
  joinedAt: string | null
  offices: Office[]
}
export interface PartyDto extends PartyBriefDto {
  charter: string
  program: string
  roster: PartyMemberDto[]
  applications: PartyMemberDto[] | null
  treasury: { number: string; balance: string } | null
  candidacies: Array<{ electionId: string; kind: ElectionKind; player: PlayerRef; listRank: number | null }>
  viewer: { role: PartyRole | null; pending: boolean; memberElsewhere: boolean; canManage: boolean; isChair: boolean; blockedByOffice: boolean }
}
export interface OfficeHolderDto {
  office: Office
  name: string
  holder: PlayerRef | null
  party: { id: string; abbreviation: string; color: string } | null
  since: string | null
  seatNo: number | null
}
export interface OfficeTermDto {
  office: Office
  name: string
  startedAt: string
  endedAt: string | null
  endReason: OfficeEndReason | null
  party: string | null
}
export interface CandidateDto {
  id: string
  player: PlayerRef
  party: { id: string; abbreviation: string; color: string; name: string } | null
  listRank: number | null
  platform: string
  status: 'ACTIVE' | 'WITHDRAWN' | 'REMOVED'
  votes: number | null
  elected: boolean
}
export interface ElectionBriefDto {
  id: string
  kind: ElectionKind
  name: string
  phase: ElectionPhase
  candidacyOpensAt: string
  votingOpensAt: string
  votingClosesAt: string
  countedAt: string | null
  candidates: number
  turnout: number
}
export interface PartyResultDto {
  party: { id: string; abbreviation: string; color: string; name: string }
  votes: number
  seats: number
  percent: string
}
export interface EndorsementDto {
  outlet: { id: string; name: string }
  party: { id: string; abbreviation: string } | null
  candidate: PlayerRef | null
  note: string
}
export interface ElectionDto extends ElectionBriefDto {
  text: string
  seats: number | null
  eligibleCitizens: number
  list: CandidateDto[]
  /** Meclis seçiminde oy verilebilecek partiler */
  parties: Array<{ id: string; abbreviation: string; color: string; name: string; candidates: number }>
  results: PartyResultDto[] | null
  vacantSeats: number | null
  endorsements: EndorsementDto[]
  viewer: {
    voted: boolean
    canVote: boolean
    voteBlockedReason: string | null
    candidacy: CandidateDto | null
    canRegister: boolean
    registerBlockedReason: string | null
    /** Meclis seçiminde listesini düzenleyebileceği parti */
    managesListOf: string | null
    /** Destek verebileceği yayın kuruluşları */
    outlets: Array<{ id: string; name: string; endorsed: boolean }>
  }
}
export interface LawBriefDto {
  id: string
  number: number
  kind: LawKind
  title: string
  status: LawStatus
  proposer: PlayerRef
  yes: number
  no: number
  abstain: number
  votingEndsAt: string
  decidedAt: string | null
  createdAt: string
}
export interface LawDto extends LawBriefDto {
  body: string
  statusNote: string
  payload: Record<string, unknown>
  /** Özetlenmiş etki (ör. "Gelir vergisi %5 → %8") */
  effect: string
  seats: number
  votes: Array<{ player: PlayerRef; choice: LawVoteChoice; party: string | null }>
  viewer: { isMp: boolean; myVote: LawVoteChoice | null; canWithdraw: boolean; canRemove: boolean }
}
export interface ParliamentDto {
  seats: OfficeHolderDto[]
  filled: number
  total: number
  speaker: OfficeHolderDto
  parties: Array<{ id: string; abbreviation: string; color: string; seats: number }>
  laws: LawBriefDto[]
  inForce: LawBriefDto[]
  viewer: { isMp: boolean; openProposals: number; isPrimeMinister: boolean }
}
export interface BudgetDto {
  holder: BudgetHolder
  name: string
  officeHolder: PlayerRef | null
  balance: string
  reserved: string
  targets: Array<'PLAYER' | 'COMPANY' | 'OUTLET' | 'CLUB'>
}
export interface GrantDto {
  id: string
  holder: BudgetHolder
  by: PlayerRef
  target: { type: 'PLAYER' | 'COMPANY' | 'OUTLET' | 'CLUB'; id: string; name: string }
  amount: string
  purpose: string
  createdAt: string
}
export interface TenderDto {
  id: string
  title: string
  description: string
  maxPrice: string
  closesAt: string
  status: TenderStatus
  createdBy: PlayerRef
  bids: number
  winner: { company: { id: string; name: string }; price: string } | null
  /** İzleyicinin yönettiği şirketlerin teklifleri */
  myBids: Array<{ companyId: string; companyName: string; price: string }>
}
export interface ReportDto {
  id: string
  office: Office
  officeName: string
  author: PlayerRef
  title: string
  body: string
  createdAt: string
}
export interface GovernmentDto {
  offices: OfficeHolderDto[]
  later: typeof LATER_OFFICES
  budgets: BudgetDto[]
  treasury: string
  tax: { transferTaxBps: number; incomeTaxBps: number; maxLoanRateBps: number }
  grants: GrantDto[]
  tenders: TenderDto[]
  reports: ReportDto[]
  viewer: { offices: Office[]; managedCompanies: Array<{ id: string; name: string }> }
}
export interface PoliticsHomeDto {
  elections: ElectionBriefDto[]
  parties: PartyBriefDto[]
  myParty: { id: string; name: string; abbreviation: string; role: PartyRole; pending: boolean } | null
  myOffices: Office[]
  parliament: { filled: number; total: number; openLaws: number }
  government: { primeMinister: PlayerRef | null; ministers: number; speaker: PlayerRef | null; governor: PlayerRef | null; centralBank: PlayerRef | null }
}
