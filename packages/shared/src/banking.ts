// BANKACILIK VE EKONOMİ — transfer, birikim hesabı, vergi, oyuncular arası kredi, borç/alacak, ekonomi göstergeleri.
// Oyunda para yoktan yaratılmaz: krediyi yalnızca gerçek oyuncular kendi paralarından verir; faiz borçludan alacaklıya geçer.
// Vergiler Devlet Hazinesi'nde toplanır; hazinenin harcanması ve vergi oranlarının belirlenmesi seçilmiş hükümetle (Aşama 9) gelir.
import { z } from 'zod'
import { idempotencyKeySchema } from './dynasty.js'

/** Varsayılan vergi oranları (baz puan: 100 = %1). Hükümet Aşama 9'da sınırlar içinde değiştirebilecek. */
export const DEFAULT_TRANSFER_TAX_BPS = 100
export const DEFAULT_INCOME_TAX_BPS = 500
export const TAX_LIMITS = { transferTaxBps: { min: 0, max: 1000 }, incomeTaxBps: { min: 0, max: 3000 } } as const

/** Vergi tutarı: aşağı yuvarlanır (1 ak altı vergi alınmaz). */
export function taxOf(amount: bigint | number, bps: number): bigint {
  return (BigInt(amount) * BigInt(bps)) / 10_000n
}
export const formatRate = (bps: number) => `%${(bps / 100).toLocaleString('tr-TR', { maximumFractionDigits: 2 })}`

export const TRANSFER_MAX = 1_000_000
/** Son 24 saatte gönderilebilecek toplam transfer (vergi dahil). Çoklu hesapla para taşımayı yavaşlatır. */
export const DAILY_TRANSFER_LIMIT = 100_000
/** Alıcı, gelen transferi bu süre içinde iade edebilir. */
export const REFUND_WINDOW_DAYS = 7

// --- Krediler ----------------------------------------------------------------
export const LOAN_MIN = 100
export const LOAN_MAX = 100_000
export const LOAN_MIN_TERM_DAYS = 1
export const LOAN_MAX_TERM_DAYS = 30
/** Toplam faiz üst sınırı (baz puan, vadenin tamamı için). Merkez Bankası politikası Aşama 9'da. */
export const LOAN_MAX_RATE_BPS = 3000
export const LOAN_OFFER_TTL_DAYS = 3
/** Art arda bu kadar taksit tam ödenemezse kredi temerrüde düşer. */
export const LOAN_DEFAULT_AFTER_MISSES = 3
export const LOAN_DEFAULT_REPUTATION_PENALTY = 10
export const LOAN_REPAID_REPUTATION_BONUS = 2
export const MAX_ACTIVE_LOANS_AS_BORROWER = 3
export const LOAN_INSTALLMENT_HOURS = 24

/** Toplam geri ödeme = anapara + toplam faiz; taksit = toplamın gün sayısına bölümü (yukarı yuvarlanır). */
export function loanTerms(principal: number, rateBps: number, termDays: number) {
  const p = BigInt(principal)
  const totalDue = p + (p * BigInt(rateBps)) / 10_000n
  const installment = (totalDue + BigInt(termDays) - 1n) / BigInt(termDays)
  return { totalDue, interest: totalDue - p, installment }
}

export const LOAN_STATUS_INFO = { ACTIVE: 'Ödeniyor', REPAID: 'Kapandı', DEFAULTED: 'Temerrütte', FORGIVEN: 'Borç silindi' } as const
export type LoanStatus = keyof typeof LOAN_STATUS_INFO
export const LOAN_OFFER_STATUS_INFO = { PENDING: 'Yanıt bekliyor', ACCEPTED: 'Kabul edildi', DECLINED: 'Reddedildi', WITHDRAWN: 'Geri çekildi', EXPIRED: 'Süresi doldu' } as const
export type LoanOfferStatus = keyof typeof LOAN_OFFER_STATUS_INFO
export const LOAN_REQUEST_STATUS_INFO = { OPEN: 'Açık', FUNDED: 'Karşılandı', CANCELLED: 'İptal edildi' } as const
export type LoanRequestStatus = keyof typeof LOAN_REQUEST_STATUS_INFO

// ----------------------------------------------------------------------------
// Doğrulama şemaları
// ----------------------------------------------------------------------------

const money = (max: number, label = 'Tutar') =>
  z
    .number({ error: `${label} gerekli` })
    .int(`${label} tam sayı olmalı`)
    .min(1, `${label} en az 1 ak olmalı`)
    .max(max, `${label} en fazla ${max.toLocaleString('tr-TR')} ak olabilir`)

/** Alıcı: oyuncu adı ya da HN ile başlayan hesap numarası. */
export const recipientSchema = z.string({ error: 'Alıcı gerekli' }).trim().min(3, 'Alıcı adı veya hesap numarası girin').max(32)

export const transferSchema = z.object({
  to: recipientSchema,
  amount: money(TRANSFER_MAX),
  description: z.string().trim().max(120, 'Açıklama en fazla 120 karakter olabilir').optional().default(''),
  idempotencyKey: idempotencyKeySchema,
})
export type TransferInput = z.input<typeof transferSchema>

export const savingsMoveSchema = z.object({ amount: money(Number.MAX_SAFE_INTEGER), idempotencyKey: idempotencyKeySchema })
export type SavingsMoveInput = z.infer<typeof savingsMoveSchema>

export const refundSchema = z.object({ reason: z.string().trim().max(120, 'Açıklama en fazla 120 karakter olabilir').optional().default('') })

const rateSchema = z
  .number({ error: 'Faiz oranı gerekli' })
  .int('Faiz baz puan cinsinden tam sayı olmalı')
  .min(0, 'Faiz eksi olamaz')
  .max(LOAN_MAX_RATE_BPS, `Toplam faiz en fazla ${formatRate(LOAN_MAX_RATE_BPS)} olabilir`)
const termSchema = z
  .number({ error: 'Vade gerekli' })
  .int('Vade tam gün olmalı')
  .min(LOAN_MIN_TERM_DAYS, `Vade en az ${LOAN_MIN_TERM_DAYS} gün`)
  .max(LOAN_MAX_TERM_DAYS, `Vade en fazla ${LOAN_MAX_TERM_DAYS} gün`)
const loanAmount = money(LOAN_MAX, 'Kredi tutarı').min(LOAN_MIN, `Kredi tutarı en az ${LOAN_MIN} ak olmalı`)

export const loanRequestSchema = z.object({
  amount: loanAmount,
  maxRateBps: rateSchema,
  termDays: termSchema,
  purpose: z.string({ error: 'Amaç gerekli' }).trim().min(3, 'Kredinin amacını en az 3 karakterle yazın').max(280, 'Amaç en fazla 280 karakter olabilir'),
})
export type LoanRequestInput = z.infer<typeof loanRequestSchema>

export const loanOfferSchema = z
  .object({
    /** Doğrudan bir oyuncuya teklif (oyuncu adı) ya da bir kredi talebine yanıt */
    borrower: z.string().trim().min(3).max(32).optional(),
    requestId: z.uuid('Geçersiz talep').optional(),
    principal: loanAmount,
    rateBps: rateSchema,
    termDays: termSchema,
    note: z.string().trim().max(280, 'Not en fazla 280 karakter olabilir').optional().default(''),
  })
  .refine((v) => !!v.borrower !== !!v.requestId, { message: 'Borçlu oyuncuyu ya da kredi talebini seçin', path: ['borrower'] })
export type LoanOfferInput = z.input<typeof loanOfferSchema>

export const loanRepaySchema = z.object({ amount: money(LOAN_MAX * 2), idempotencyKey: idempotencyKeySchema })

// ----------------------------------------------------------------------------
// API veri tipleri
// ----------------------------------------------------------------------------

export interface TaxPolicyDto {
  transferTaxBps: number
  incomeTaxBps: number
  updatedAt: string
}

export interface BankOverviewDto {
  main: { id: string; number: string; balance: string }
  savings: { id: string; number: string; balance: string } | null
  tax: TaxPolicyDto
  /** Son 24 saatte daha gönderilebilecek transfer tutarı (vergi dahil) */
  dailyTransferLeft: string
}

export interface RecipientDto {
  profileId: string
  username: string
  avatar: number
  accountNumber: string
}

export interface TransferResultDto {
  transactionId: string
  amount: string
  tax: string
  total: string
  to: RecipientDto
  balance: string
}

export interface TransactionDetailDto {
  id: string
  type: string
  description: string
  createdAt: string
  lines: Array<{ accountNumber: string; owner: string; amount: string }>
  /** Görüntüleyen oyuncunun hesabına etkisi */
  myAmount: string
  reversedBy: string | null
  reverses: string | null
  /** Görüntüleyen bu transferi iade edebilir mi (alıcı ve süre içinde) */
  canRefund: boolean
  refundableUntil: string | null
}

export interface LoanPartyDto {
  id: string
  username: string
  avatar: number
  reputation: number
}

export interface LoanRequestDto {
  id: string
  borrower: LoanPartyDto & { activeLoans: number; defaults: number }
  amount: string
  maxRateBps: number
  termDays: number
  purpose: string
  status: LoanRequestStatus
  createdAt: string
  offers: number
}

export interface LoanOfferDto {
  id: string
  lender: LoanPartyDto
  borrower: LoanPartyDto
  requestId: string | null
  principal: string
  rateBps: number
  termDays: number
  totalDue: string
  installment: string
  note: string
  status: LoanOfferStatus
  expiresAt: string
  createdAt: string
}

export interface LoanDto {
  id: string
  lender: LoanPartyDto
  borrower: LoanPartyDto
  principal: string
  rateBps: number
  termDays: number
  totalDue: string
  installment: string
  repaid: string
  remaining: string
  /** Bugüne kadar ödenmiş olması gereken ama ödenmemiş tutar */
  overdue: string
  missedPayments: number
  installmentsDue: number
  status: LoanStatus
  nextDueAt: string | null
  startedAt: string
  closedAt: string | null
  role: 'BORROWER' | 'LENDER'
}

export interface LoanEventDto {
  id: string
  kind: 'DISBURSED' | 'PAID' | 'PARTIAL' | 'MISSED' | 'DEFAULTED' | 'REPAID' | 'FORGIVEN' | 'PREPAID'
  text: string
  amount: string | null
  createdAt: string
}

export interface LoanDetailDto extends LoanDto {
  events: LoanEventDto[]
}

export interface MyLoansDto {
  borrowed: LoanDto[]
  lent: LoanDto[]
  incomingOffers: LoanOfferDto[]
  outgoingOffers: LoanOfferDto[]
  myRequest: LoanRequestDto | null
}

/** Borç ve alacakların toplu görünümü (krediler + ödenmemiş maaşlar). */
export interface DebtsDto {
  totalDebt: string
  totalClaims: string
  loansOwed: Array<{ loanId: string; counterparty: string; remaining: string; overdue: string; status: LoanStatus }>
  loansReceivable: Array<{ loanId: string; counterparty: string; remaining: string; overdue: string; status: LoanStatus }>
  /** Ödenmemiş maaş alacakların (çalışan olarak) */
  salaryClaims: Array<{ contractId: string; employer: string; owed: string; active: boolean }>
  /** Ödemediğin maaş borçların (işveren olarak) */
  salaryDebts: Array<{ contractId: string; employee: string; employer: string; owed: string; active: boolean }>
}

export interface EconomyOverviewDto {
  /** Oyuncu, hanedan ve devlet hesaplarındaki toplam para (Hazine'den çıkmış para arzı) */
  moneySupply: string
  playerMoney: string
  dynastyMoney: string
  companyMoney: string
  /** Siyasi parti kasaları */
  partyMoney: string
  /** Meclisin bütçe kanunuyla hazineden aktarılan bakanlık/valilik bütçeleri */
  stateBudgets: string
  activeCompanies: number
  stateTreasury: string
  taxCollected24h: string
  transferVolume24h: string
  salaryVolume24h: string
  activeLoans: number
  loansOutstanding: string
  defaultedLoans: number
  citizens: number
  tax: TaxPolicyDto
  ledgerOk: boolean
}
