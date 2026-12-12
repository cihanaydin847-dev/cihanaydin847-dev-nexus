// MEDYA — yayın kuruluşları, yazar/editör kadrosu, haber yayımlama, manşet, tepkiler, yorumlar, okunma sayıları,
// abonelik, reklam, medya itibarı ve kuruluşlar arası sıralama; şikâyet, moderasyon ve itiraz.
// Kurallar: kuruluşları yalnızca gerçek oyuncular kurar ve yönetir. Para hareketleri (kuruluş, abonelik, reklam,
// ödeme) yalnızca sunucuda çift taraflı defterle yapılır. Kişisel veri (e-posta, telefon, T.C. kimlik no, IBAN)
// içeren haber ve yorumlar sunucuda reddedilir; şikâyet eşiğini aşan içerik otomatik gizlenir, moderatör karar verir,
// yazar itiraz edebilir.
import { z } from 'zod'
import { idempotencyKeySchema } from './dynasty.js'
import { REPORT_REASONS, type ReportReason } from './realtime.js'

export const MEDIA_TYPES = ['NEWSPAPER', 'TV', 'NEWS_SITE', 'DIGITAL_AGENCY', 'MAGAZINE', 'INDEPENDENT'] as const
export type MediaType = (typeof MEDIA_TYPES)[number]
export const MEDIA_TYPE_INFO: Record<MediaType, { name: string; icon: string }> = {
  NEWSPAPER: { name: 'Gazete', icon: 'newspaper-variant-outline' },
  TV: { name: 'Televizyon', icon: 'television-classic' },
  NEWS_SITE: { name: 'Haber sitesi', icon: 'web' },
  DIGITAL_AGENCY: { name: 'Dijital medya ajansı', icon: 'cellphone-text' },
  MAGAZINE: { name: 'Dergi', icon: 'book-open-page-variant-outline' },
  INDEPENDENT: { name: 'Bağımsız yayın kuruluşu', icon: 'microphone-outline' },
}

/** Kuruluş harcı (Devlet Hazinesi'ne) ve kuruluş kasasına konan asgari sermaye */
export const MEDIA_FOUNDING_FEE = 1_500
export const MEDIA_MIN_CAPITAL = 500
/** Bir oyuncunun sahibi olabileceği en fazla etkin kuruluş */
export const MAX_OUTLETS_OWNED = 2
/** Sahip dışındaki kadro (editör + yazar) üst sınırı */
export const MAX_MEDIA_STAFF = 10
export const MEDIA_START_REPUTATION = 50
/** Şikâyetle gizlenen haber kuruluşun itibarından düşer; itiraz kabul edilirse geri verilir */
export const HIDDEN_ARTICLE_REPUTATION_PENALTY = 5
/** Bu sayıda farklı oyuncu şikâyet edince haber/yorum moderatör kararına kadar gizlenir */
export const CONTENT_REPORT_HIDE_THRESHOLD = 3
export const SUBSCRIPTION_DAYS = 7
export const SUBSCRIPTION_PRICE_MAX = 10_000
export const AD_PRICE_MAX = 10_000
export const AD_MAX_DAYS = 7
export const ARTICLE_PAGE_SIZE = 20
export const COMMENT_MAX = 500

export const MEDIA_STAFF_ROLES = ['EDITOR', 'WRITER'] as const
export type MediaStaffRole = (typeof MEDIA_STAFF_ROLES)[number]
export const MEDIA_ROLE_INFO: Record<MediaStaffRole | 'OWNER', string> = { OWNER: 'Sahibi (genel yayın yönetmeni)', EDITOR: 'Editör', WRITER: 'Yazar' }

export const ARTICLE_CATEGORIES = ['AGENDA', 'POLITICS', 'ECONOMY', 'SPORTS', 'CULTURE', 'OPINION'] as const
export type ArticleCategory = (typeof ARTICLE_CATEGORIES)[number]
export const ARTICLE_CATEGORY_INFO: Record<ArticleCategory, string> = {
  AGENDA: 'Gündem',
  POLITICS: 'Siyaset',
  ECONOMY: 'Ekonomi',
  SPORTS: 'Spor',
  CULTURE: 'Kültür-sanat',
  OPINION: 'Köşe yazısı',
}

export const ARTICLE_STATUS_INFO = {
  DRAFT: 'Taslak',
  SUBMITTED: 'Editör onayı bekliyor',
  PUBLISHED: 'Yayında',
  REJECTED: 'Editör geri çevirdi',
  HIDDEN: 'Gizlendi (moderasyon)',
  RETRACTED: 'Yayından kaldırıldı',
} as const
export type ArticleStatus = keyof typeof ARTICLE_STATUS_INFO

export const REACTIONS = ['LIKE', 'DISLIKE', 'WOW', 'ANGRY'] as const
export type Reaction = (typeof REACTIONS)[number]
export const REACTION_INFO: Record<Reaction, { name: string; icon: string }> = {
  LIKE: { name: 'Beğendim', icon: 'thumb-up-outline' },
  DISLIKE: { name: 'Beğenmedim', icon: 'thumb-down-outline' },
  WOW: { name: 'Şaşırdım', icon: 'emoticon-excited-outline' },
  ANGRY: { name: 'Kızdım', icon: 'emoticon-angry-outline' },
}

/**
 * Etki puanı (kuruluşlar arası sıralama): itibar × 2 + abone/takipçi × 5 + son 30 gün okunma / 10.
 * Formül açıktır; sunucu hesaplar, istemci yalnızca gösterir.
 */
export function influenceScore(reputation: number, subscribers: number, reads30d: number) {
  return reputation * 2 + subscribers * 5 + Math.floor(reads30d / 10)
}

const PERSONAL_DATA_PATTERNS: Array<{ re: RegExp; label: string }> = [
  { re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/, label: 'e-posta adresi' },
  { re: /\bTR\s?\d{2}(?:\s?\d{4}){5}\s?\d{2}\b/i, label: 'IBAN' },
  { re: /(?<!\d)[1-9]\d{10}(?!\d)/, label: 'T.C. kimlik numarası' },
  { re: /(?<!\d)(?:\+?90[\s-]?)?0?5\d{2}[\s-]?\d{3}[\s-]?\d{2}[\s-]?\d{2}(?!\d)/, label: 'telefon numarası' },
]

/**
 * Gerçek kişilere ait kişisel veri izi arar (e-posta, IBAN, T.C. kimlik no, cep telefonu).
 * Bulursa türünü döner; sunucu bu içeriği yayımlamaz. Oyun içi para tutarları (ör. "1.000 ak") etkilenmez.
 */
export function detectPersonalData(text: string): string | null {
  for (const p of PERSONAL_DATA_PATTERNS) if (p.re.test(text)) return p.label
  return null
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

export const outletNameSchema = z
  .string({ error: 'Kuruluş adı gerekli' })
  .trim()
  .transform((v) => v.replace(/\s+/g, ' '))
  .pipe(
    z
      .string()
      .min(3, 'Kuruluş adı en az 3 karakter olmalı')
      .max(40, 'Kuruluş adı en fazla 40 karakter olabilir')
      .regex(/^[A-Za-z0-9ÇĞİÖŞÜçğıöşüÂâÎîÛû'&.\- ]+$/, 'Kuruluş adında harf, rakam, boşluk ve . - & \' kullanılabilir'),
  )
const descriptionSchema = z.string().trim().max(500, 'Tanıtım en fazla 500 karakter olabilir')
const playerNameRef = z.string({ error: 'Oyuncu adı gerekli' }).trim().min(3, 'Oyuncu adı girin').max(32)

export const foundOutletSchema = z.object({
  name: outletNameSchema,
  type: z.enum(MEDIA_TYPES, { error: 'Kuruluş türü seçin' }),
  description: descriptionSchema.optional().default(''),
  capital: money(1_000_000_000, 'Sermaye').min(MEDIA_MIN_CAPITAL, `Sermaye en az ${MEDIA_MIN_CAPITAL.toLocaleString('tr-TR')} ak olmalı`),
  idempotencyKey: idempotencyKeySchema,
})
export type FoundOutletInput = z.input<typeof foundOutletSchema>

export const updateOutletSchema = z.object({
  description: descriptionSchema.optional(),
  /** 0 → ücretsiz takip; >0 → 7 günlük abonelik ücreti */
  subscriptionPrice: money(SUBSCRIPTION_PRICE_MAX, 'Abonelik ücreti', 0).optional(),
  /** 0 → reklam kabul edilmiyor; >0 → günlük reklam ücreti */
  adPricePerDay: money(AD_PRICE_MAX, 'Günlük reklam ücreti', 0).optional(),
})
export type UpdateOutletInput = z.input<typeof updateOutletSchema>

export const outletMoneySchema = z.object({ amount: money(1_000_000_000), idempotencyKey: idempotencyKeySchema })
export const outletPayoutSchema = z.object({ to: playerNameRef, amount: money(1_000_000_000), idempotencyKey: idempotencyKeySchema })
export const staffInviteSchema = z.object({ username: playerNameRef, role: z.enum(MEDIA_STAFF_ROLES, { error: 'Görev seçin' }) })
export const staffRoleSchema = z.object({ role: z.enum(MEDIA_STAFF_ROLES, { error: 'Görev seçin' }) })

export const articleSchema = z.object({
  title: z.string({ error: 'Başlık gerekli' }).trim().min(5, 'Başlık en az 5 karakter olmalı').max(120, 'Başlık en fazla 120 karakter olabilir'),
  summary: z.string().trim().max(280, 'Özet en fazla 280 karakter olabilir').optional().default(''),
  body: z.string({ error: 'Metin gerekli' }).trim().min(20, 'Haber metni en az 20 karakter olmalı').max(10_000, 'Haber metni en fazla 10.000 karakter olabilir'),
  category: z.enum(ARTICLE_CATEGORIES, { error: 'Kategori seçin' }),
  /** Yalnızca aboneler (ücretli abonelik) okuyabilir */
  subscribersOnly: z.boolean().optional().default(false),
})
export type ArticleInput = z.input<typeof articleSchema>
export const rejectArticleSchema = z.object({ note: z.string().trim().max(280, 'Not en fazla 280 karakter olabilir').optional().default('') })

export const reactSchema = z.object({ reaction: z.enum(REACTIONS, { error: 'Tepki seçin' }).nullable() })
export const commentSchema = z.object({
  body: z.string({ error: 'Yorum gerekli' }).trim().min(1, 'Yorum boş olamaz').max(COMMENT_MAX, `Yorum en fazla ${COMMENT_MAX} karakter olabilir`),
  clientId: idempotencyKeySchema,
})

export const subscribeSchema = z.object({ idempotencyKey: idempotencyKeySchema })

export const adSchema = z.object({
  text: z.string({ error: 'Reklam metni gerekli' }).trim().min(5, 'Reklam metni en az 5 karakter olmalı').max(140, 'Reklam metni en fazla 140 karakter olabilir'),
  days: z.number({ error: 'Gün sayısı gerekli' }).int().min(1, 'En az 1 gün').max(AD_MAX_DAYS, `En fazla ${AD_MAX_DAYS} gün`),
  /** Reklamı bir şirket adına vermek için (yalnız o şirketin yöneticileri) */
  asCompanyId: z.uuid().optional(),
  idempotencyKey: idempotencyKeySchema,
})
export type AdInput = z.input<typeof adSchema>

export const contentReportSchema = z.object({
  reason: z.enum(REPORT_REASONS, { error: 'Şikâyet nedeni seçin' }),
  note: z.string().trim().max(280, 'Not en fazla 280 karakter olabilir').optional().default(''),
})
export const appealSchema = z.object({ note: z.string({ error: 'İtiraz gerekçesi gerekli' }).trim().min(10, 'Gerekçe en az 10 karakter olmalı').max(500, 'Gerekçe en fazla 500 karakter olabilir') })
export const MODERATION_DECISIONS = ['RESTORE', 'HIDE'] as const
export type ModerationDecision = (typeof MODERATION_DECISIONS)[number]
export const moderationDecisionSchema = z.object({
  decision: z.enum(MODERATION_DECISIONS, { error: 'Karar seçin' }),
  note: z.string().trim().max(280, 'Not en fazla 280 karakter olabilir').optional().default(''),
})

// ----------------------------------------------------------------------------
// API veri tipleri
// ----------------------------------------------------------------------------

type PlayerRef = { id: string; username: string; avatar: number }

export interface OutletBriefDto {
  id: string
  name: string
  type: MediaType
  status: 'ACTIVE' | 'CLOSED'
  reputation: number
  owner: PlayerRef
  subscribers: number
  articles: number
  influence: number
  subscriptionPrice: string
  createdAt: string
}

export interface AdDto {
  id: string
  text: string
  buyer: { type: 'PLAYER' | 'COMPANY'; id: string; name: string }
  amount: string
  startsAt: string
  endsAt: string
}

export interface ArticleBriefDto {
  id: string
  outlet: { id: string; name: string; type: MediaType }
  author: PlayerRef
  title: string
  summary: string
  category: ArticleCategory
  status: ArticleStatus
  subscribersOnly: boolean
  headline: boolean
  reads: number
  reactions: Record<Reaction, number>
  comments: number
  publishedAt: string | null
  createdAt: string
}

export interface ArticleDto extends ArticleBriefDto {
  /** Abone olmayan okura kilitli haberde null */
  body: string | null
  locked: boolean
  myReaction: Reaction | null
  /** Kuruluşun yayındaki reklamları (ücretli, süreli) */
  ads: AdDto[]
  rejectNote: string
  hiddenReason: string | null
  appeal: { note: string; status: 'PENDING' | 'ACCEPTED' | 'REJECTED'; createdAt: string } | null
  viewer: { canEdit: boolean; canPublish: boolean; canAppeal: boolean; canReport: boolean; reported: boolean }
}

export interface CommentDto {
  id: string
  author: PlayerRef
  body: string
  hidden: boolean
  mine: boolean
  canAppeal: boolean
  appealStatus: 'PENDING' | 'ACCEPTED' | 'REJECTED' | null
  createdAt: string
}

export interface MediaStaffDto {
  player: PlayerRef
  role: MediaStaffRole
  status: 'INVITED' | 'ACTIVE'
  articles: number
  joinedAt: string | null
}

export interface OutletDto extends OutletBriefDto {
  description: string
  adPricePerDay: string
  staff: MediaStaffDto[]
  headline: ArticleBriefDto | null
  ads: AdDto[]
  reads30d: number
  /** Kasa bakiyesi yalnız sahip ve editörlere gösterilir */
  treasury: { number: string; balance: string } | null
  viewer: {
    role: MediaStaffRole | 'OWNER' | null
    invited: MediaStaffRole | null
    subscribed: boolean
    subscriptionEndsAt: string | null
    canWrite: boolean
    canPublish: boolean
    isOwner: boolean
  }
  pendingCount: number | null
}

export interface MyMediaDto {
  owned: OutletBriefDto[]
  staff: Array<OutletBriefDto & { role: MediaStaffRole }>
  invites: Array<{ outlet: OutletBriefDto; role: MediaStaffRole }>
  subscriptions: Array<{ outlet: OutletBriefDto; endsAt: string | null }>
  drafts: ArticleBriefDto[]
}

export interface ModerationItemDto {
  /** Bildirilen içerik türü */
  type: 'ARTICLE' | 'COMMENT' | 'CHAT'
  id: string
  author: { id: string; username: string }
  excerpt: string
  hidden: boolean
  reports: Array<{ reason: ReportReason; note: string; reporter: string; createdAt: string }>
  appeal: { note: string; createdAt: string } | null
  context: string
}
