// ŞİRKETLER — kuruluş, ortaklık ve hisse sistemi, yönetim, ürün/hizmet satışı, ticari sözleşmeler, gelir-gider raporu.
// Kurallar: şirketi yalnızca gerçek oyuncular kurar ve yönetir (NPC yok). Hisselerin toplamı her an şirketin
// toplam hissesine eşittir (veritabanında denetlenir). Kasadan para yalnızca maaş, sözleşme ödemesi, başka şirketten
// alım, kâr payı ve tasfiye ile çıkar: yöneticiler kasayı keyfî olarak boşaltamaz. Çalışanı olmayan şirketin satış ve
// sözleşme kapasitesi düşüktür.
import { z } from 'zod'
import { idempotencyKeySchema } from './dynasty.js'

export const SECTORS = ['CONSTRUCTION', 'TECHNOLOGY', 'LOGISTICS', 'FINANCE', 'MEDIA', 'ENERGY', 'TRADE', 'TRANSPORT', 'ENTERTAINMENT', 'SPORTS'] as const
export type Sector = (typeof SECTORS)[number]
export const SECTOR_INFO: Record<Sector, { name: string; icon: string }> = {
  CONSTRUCTION: { name: 'İnşaat', icon: 'crane' },
  TECHNOLOGY: { name: 'Teknoloji', icon: 'chip' },
  LOGISTICS: { name: 'Lojistik', icon: 'truck-delivery-outline' },
  FINANCE: { name: 'Finans', icon: 'finance' },
  MEDIA: { name: 'Medya', icon: 'newspaper-variant-outline' },
  ENERGY: { name: 'Enerji', icon: 'lightning-bolt-outline' },
  TRADE: { name: 'Ticaret', icon: 'storefront-outline' },
  TRANSPORT: { name: 'Ulaşım', icon: 'bus' },
  ENTERTAINMENT: { name: 'Eğlence', icon: 'drama-masks' },
  SPORTS: { name: 'Spor', icon: 'soccer' },
}

/** Kuruluş harcı (Devlet Hazinesi'ne) ve şirket kasasına konan asgari sermaye */
export const COMPANY_FOUNDING_FEE = 2_000
export const COMPANY_MIN_CAPITAL = 1_000
/** Kuruluşta çıkarılan toplam hisse (tamamı kurucuya) */
export const COMPANY_TOTAL_SHARES = 1_000
/** Bir oyuncunun yöneticisi (CEO) olabileceği en fazla etkin şirket */
export const MAX_COMPANIES_AS_CEO = 3
export const MAX_MANAGERS = 3
export const COMPANY_START_REPUTATION = 50
/** Ortaklar kurulu kararı: oyların hisse ağırlığı toplam hissenin yarısını aşınca karar hemen uygulanır */
export const PROPOSAL_TTL_DAYS = 3
export const SHARE_PRICE_MAX = 1_000_000
export const MAX_PRODUCTS = 10
export const PRODUCT_PRICE_MAX = 1_000_000
/** Günlük satış kapasitesi: çalışanı olmayan şirket yalnızca temel kapasiteyle satar */
export const BASE_DAILY_CAPACITY = 3
export const CAPACITY_PER_EMPLOYEE = 10
export const dailyCapacity = (employees: number) => BASE_DAILY_CAPACITY + CAPACITY_PER_EMPLOYEE * employees
/** Alacaklı (hizmeti veren) olarak aynı anda yürütülebilecek sözleşme sayısı: 1 + çalışan sayısı (en fazla 20) */
export const contractCapacity = (employees: number) => Math.min(20, 1 + employees)
/** Ticari sözleşmeler */
export const TRADE_CONTRACT_OFFER_TTL_DAYS = 3
export const TRADE_CONTRACT_MAX_INSTALLMENTS = 30
export const TRADE_CONTRACT_MAX_AMOUNT = 1_000_000
export const TRADE_CONTRACT_BREACH_AFTER_MISSES = 2
export const BREACH_REPUTATION_PENALTY = 10
export const COMPLETION_REPUTATION_BONUS = 2

export const COMPANY_OFFICER_ROLES = ['CEO', 'MANAGER'] as const
export type CompanyOfficerRole = (typeof COMPANY_OFFICER_ROLES)[number]
export const COMPANY_ROLE_INFO: Record<CompanyOfficerRole, string> = { CEO: 'Genel Müdür', MANAGER: 'Yönetici' }

export const PROPOSAL_KINDS = ['APPOINT_CEO', 'DIVIDEND', 'DISSOLVE'] as const
export type ProposalKind = (typeof PROPOSAL_KINDS)[number]
export const PROPOSAL_KIND_INFO: Record<ProposalKind, { name: string; text: string }> = {
  APPOINT_CEO: { name: 'Genel müdür atama', text: 'Şirketin yönetimini bir oyuncuya verir.' },
  DIVIDEND: { name: 'Kâr payı dağıtımı', text: 'Kasadan ortaklara hisseleri oranında para dağıtılır (gelir vergisi kesilir).' },
  DISSOLVE: { name: 'Şirketi kapatma (tasfiye)', text: 'Sözleşmeler ve iş ilişkileri sona erer, kasa ortaklara hisseleri oranında dağıtılır.' },
}
export const PROPOSAL_STATUS_INFO = { OPEN: 'Oylamada', PASSED: 'Kabul edildi', REJECTED: 'Reddedildi', EXPIRED: 'Süresi doldu', CANCELLED: 'Geri çekildi' } as const
export type ProposalStatus = keyof typeof PROPOSAL_STATUS_INFO

export const TRADE_CATEGORIES = ['SUPPLY', 'SERVICE', 'PARTNERSHIP', 'OTHER'] as const
export type TradeCategory = (typeof TRADE_CATEGORIES)[number]
export const TRADE_CATEGORY_INFO: Record<TradeCategory, string> = { SUPPLY: 'Tedarik', SERVICE: 'Hizmet', PARTNERSHIP: 'İş birliği', OTHER: 'Diğer' }
export const TRADE_STATUS_INFO = {
  PROPOSED: 'Yanıt bekliyor',
  ACTIVE: 'Yürürlükte',
  COMPLETED: 'Tamamlandı',
  DECLINED: 'Reddedildi',
  CANCELLED: 'Geri çekildi',
  EXPIRED: 'Süresi doldu',
  BREACHED: 'İhlal edildi',
  RELEASED: 'Alacaklı sonlandırdı',
  DISSOLVED: 'Şirket kapandı',
} as const
export type TradeContractStatus = keyof typeof TRADE_STATUS_INFO

export const PARTY_TYPES = ['PLAYER', 'COMPANY'] as const
export type PartyType = (typeof PARTY_TYPES)[number]

/** Hisse yüzdesi (binde birlik hassasiyet), ör. 255/1000 → "%25,5" */
export function sharePercent(shares: number, total: number) {
  if (!total) return '%0'
  const v = Math.round((shares / total) * 1000) / 10
  return `%${v.toLocaleString('tr-TR', { maximumFractionDigits: 1 })}`
}

/** Kâr payı/tasfiye dağıtımı: her ortağa aşağı yuvarlanmış payı; kalan kuruş en büyük ortağa. Toplam tam olarak `amount`. */
export function distributeProRata(amount: bigint, holdings: Array<{ id: string; shares: number }>): Array<{ id: string; amount: bigint }> {
  const total = holdings.reduce((s, h) => s + h.shares, 0)
  if (!total || amount <= 0n) return []
  const out = holdings.map((h) => ({ id: h.id, amount: (amount * BigInt(h.shares)) / BigInt(total) }))
  const rest = amount - out.reduce((s, o) => s + o.amount, 0n)
  if (rest > 0n) {
    let top = 0
    holdings.forEach((h, i) => (h.shares > holdings[top]!.shares ? (top = i) : null))
    out[top]!.amount += rest
  }
  return out.filter((o) => o.amount > 0n)
}

// ----------------------------------------------------------------------------
// Doğrulama şemaları
// ----------------------------------------------------------------------------

const money = (max: number, label = 'Tutar') =>
  z
    .number({ error: `${label} gerekli` })
    .int(`${label} tam sayı olmalı`)
    .min(1, `${label} en az 1 ak olmalı`)
    .max(max, `${label} en fazla ${max.toLocaleString('tr-TR')} ak olabilir`)

export const companyNameSchema = z
  .string({ error: 'Şirket adı gerekli' })
  .trim()
  .transform((v) => v.replace(/\s+/g, ' '))
  .pipe(
    z
      .string()
      .min(3, 'Şirket adı en az 3 karakter olmalı')
      .max(40, 'Şirket adı en fazla 40 karakter olabilir')
      .regex(/^[A-Za-z0-9ÇĞİÖŞÜçğıöşüÂâÎîÛû'&.\- ]+$/, 'Şirket adında harf, rakam, boşluk ve . - & \' kullanılabilir'),
  )
export const companyDescriptionSchema = z.string().trim().max(500, 'Tanıtım en fazla 500 karakter olabilir')
const playerNameRef = z.string({ error: 'Oyuncu adı gerekli' }).trim().min(3, 'Oyuncu adı girin').max(32)

export const foundCompanySchema = z.object({
  name: companyNameSchema,
  sector: z.enum(SECTORS, { error: 'Sektör seçin' }),
  description: companyDescriptionSchema.optional().default(''),
  capital: money(1_000_000_000, 'Sermaye').min(COMPANY_MIN_CAPITAL, `Sermaye en az ${COMPANY_MIN_CAPITAL.toLocaleString('tr-TR')} ak olmalı`),
  idempotencyKey: idempotencyKeySchema,
})
export type FoundCompanyInput = z.input<typeof foundCompanySchema>

export const updateCompanySchema = z.object({ description: companyDescriptionSchema })
export const companyDepositSchema = z.object({ amount: money(1_000_000_000), idempotencyKey: idempotencyKeySchema })
export const managerSchema = z.object({ username: playerNameRef })

export const productSchema = z.object({
  name: z.string({ error: 'Ad gerekli' }).trim().min(3, 'Ad en az 3 karakter olmalı').max(60, 'Ad en fazla 60 karakter olabilir'),
  description: z.string().trim().max(280, 'Açıklama en fazla 280 karakter olabilir').optional().default(''),
  unit: z.string().trim().min(1, 'Birim gerekli').max(20, 'Birim en fazla 20 karakter').optional().default('adet'),
  price: money(PRODUCT_PRICE_MAX, 'Fiyat'),
})
export type ProductInput = z.input<typeof productSchema>
export const updateProductSchema = z.object({ price: money(PRODUCT_PRICE_MAX, 'Fiyat').optional(), active: z.boolean().optional() })
export const purchaseSchema = z.object({
  quantity: z.number({ error: 'Miktar gerekli' }).int('Miktar tam sayı olmalı').min(1, 'En az 1').max(1000, 'En fazla 1000'),
  /** Alımı bir şirket adına yapmak için (yalnız o şirketin yöneticileri) */
  asCompanyId: z.uuid().optional(),
  idempotencyKey: idempotencyKeySchema,
})
export type PurchaseInput = z.input<typeof purchaseSchema>

export const proposalSchema = z
  .object({
    kind: z.enum(PROPOSAL_KINDS, { error: 'Karar türü seçin' }),
    ceoUsername: playerNameRef.optional(),
    amount: money(1_000_000_000, 'Dağıtılacak tutar').optional(),
    note: z.string().trim().max(280, 'Not en fazla 280 karakter olabilir').optional().default(''),
  })
  .refine((v) => v.kind !== 'APPOINT_CEO' || !!v.ceoUsername, { message: 'Atanacak oyuncuyu yazın', path: ['ceoUsername'] })
  .refine((v) => v.kind !== 'DIVIDEND' || !!v.amount, { message: 'Dağıtılacak tutarı girin', path: ['amount'] })
export type ProposalInput = z.input<typeof proposalSchema>
export const voteSchema = z.object({ approve: z.boolean({ error: 'Oy gerekli' }) })

const sharesField = z.number({ error: 'Hisse adedi gerekli' }).int('Hisse adedi tam sayı olmalı').min(1, 'En az 1 hisse').max(COMPANY_TOTAL_SHARES, `En fazla ${COMPANY_TOTAL_SHARES} hisse`)
export const sellOrderSchema = z.object({ companyId: z.uuid('Geçersiz şirket'), shares: sharesField, pricePerShare: money(SHARE_PRICE_MAX, 'Hisse fiyatı') })
export type SellOrderInput = z.input<typeof sellOrderSchema>
export const buySharesSchema = z.object({ shares: sharesField, idempotencyKey: idempotencyKeySchema })
export const shareTransferSchema = z.object({ to: playerNameRef, shares: sharesField })

export const tradeContractSchema = z.object({
  /** Teklifi bir şirket adına veriyorsan şirket; boşsa kendi adına */
  asCompanyId: z.uuid().optional(),
  counterpartyType: z.enum(PARTY_TYPES, { error: 'Karşı taraf türü seçin' }),
  /** Oyuncu adı ya da şirket adı */
  counterparty: z.string({ error: 'Karşı taraf gerekli' }).trim().min(3, 'Karşı tarafı yazın').max(40),
  /** Teklifi veren ödeyen mi (PAYER) yoksa hizmeti verip ödeme alan mı (PAYEE)? */
  proposerRole: z.enum(['PAYER', 'PAYEE'], { error: 'Rolünüzü seçin' }),
  category: z.enum(TRADE_CATEGORIES, { error: 'Sözleşme türü seçin' }),
  title: z.string({ error: 'Başlık gerekli' }).trim().min(3, 'Başlık en az 3 karakter olmalı').max(60, 'Başlık en fazla 60 karakter olabilir'),
  terms: z.string().trim().max(1000, 'Şartlar en fazla 1000 karakter olabilir').optional().default(''),
  amountPerInstallment: money(TRADE_CONTRACT_MAX_AMOUNT, 'Taksit tutarı'),
  installments: z.number({ error: 'Taksit sayısı gerekli' }).int().min(1, 'En az 1 taksit').max(TRADE_CONTRACT_MAX_INSTALLMENTS, `En fazla ${TRADE_CONTRACT_MAX_INSTALLMENTS} taksit`),
})
export type TradeContractInput = z.input<typeof tradeContractSchema>

// ----------------------------------------------------------------------------
// API veri tipleri
// ----------------------------------------------------------------------------

export interface CompanyBriefDto {
  id: string
  name: string
  sector: Sector
  status: 'ACTIVE' | 'DISSOLVED'
  reputation: number
  ceo: { id: string; username: string; avatar: number } | null
  employees: number
  lastPrice: string | null
  marketCap: string | null
  createdAt: string
}

export interface ShareholderDto {
  player: { id: string; username: string; avatar: number }
  shares: number
  percent: string
}

export interface ProductDto {
  id: string
  name: string
  description: string
  unit: string
  price: string
  active: boolean
  soldToday: number
  totalSold: number
}

export interface CompanyDto extends CompanyBriefDto {
  description: string
  founder: { id: string; username: string; avatar: number }
  totalShares: number
  shareholders: ShareholderDto[]
  managers: Array<{ id: string; username: string; avatar: number }>
  products: ProductDto[]
  capacity: { daily: number; usedToday: number; contracts: number; activeContracts: number }
  /** Kasa bakiyesi yalnız ortaklar ve yöneticilere gösterilir */
  treasury: { number: string; balance: string } | null
  rating: number | null
  reviewCount: number
  dissolvedAt: string | null
  viewer: { role: CompanyOfficerRole | null; shares: number; canManage: boolean; isShareholder: boolean; controls: boolean }
}

export interface MyCompaniesDto {
  managed: Array<CompanyBriefDto & { role: CompanyOfficerRole }>
  holdings: Array<CompanyBriefDto & { shares: number; percent: string; listed: number }>
}

export interface ProposalDto {
  id: string
  kind: ProposalKind
  status: ProposalStatus
  proposer: { id: string; username: string }
  target: { id: string; username: string } | null
  amount: string | null
  note: string
  yesShares: number
  noShares: number
  totalShares: number
  myVote: boolean | null
  canVote: boolean
  canCancel: boolean
  expiresAt: string
  createdAt: string
  decidedAt: string | null
}

export interface ShareOrderDto {
  id: string
  company: { id: string; name: string }
  seller: { id: string; username: string }
  shares: number
  pricePerShare: string
  status: 'OPEN' | 'FILLED' | 'CANCELLED'
  mine: boolean
  createdAt: string
}

export interface ShareTradeDto {
  id: string
  buyer: string
  seller: string
  shares: number
  pricePerShare: string
  createdAt: string
}

export interface MarketRowDto {
  company: CompanyBriefDto
  bestAsk: string | null
  sharesForSale: number
  volume24h: number
  change24h: string | null
}

export interface MarketCompanyDto {
  company: CompanyBriefDto & { totalShares: number }
  orders: ShareOrderDto[]
  trades: ShareTradeDto[]
  myShares: number
  myListed: number
  tax: { transferTaxBps: number }
}

export interface TradePartyDto {
  type: PartyType
  id: string
  name: string
}

export interface TradeContractDto {
  id: string
  category: TradeCategory
  title: string
  terms: string
  payer: TradePartyDto
  payee: TradePartyDto
  proposerSide: 'PAYER' | 'PAYEE'
  amountPerInstallment: string
  installments: number
  installmentsPaid: number
  totalPaid: string
  missedPayments: number
  status: TradeContractStatus
  nextDueAt: string | null
  expiresAt: string | null
  createdAt: string
  closedAt: string | null
  myRole: 'PAYER' | 'PAYEE' | null
  canAccept: boolean
  canCancel: boolean
  canRelease: boolean
  events: Array<{ id: string; kind: string; text: string; createdAt: string }>
}

export interface CompanyReportDto {
  days: number
  income: Array<{ type: string; label: string; amount: string }>
  expense: Array<{ type: string; label: string; amount: string }>
  totalIncome: string
  totalExpense: string
  net: string
  balance: string
}

export interface PurchaseResultDto {
  saleId: string
  product: string
  quantity: number
  total: string
  tax: string
  buyer: TradePartyDto
  balance: string
}
