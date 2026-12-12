// KARİYER SİSTEMİ — meslekler, iş ilanları, başvurular, sözleşmeler, maaş, kariyer geçmişi.
// İş ilanlarını yalnızca gerçek oyuncular ve oyuncuların yönettiği kurumlar (şimdilik hanedanlar; şirketler Aşama 6) açar.
// Maaşlar işverenin hesabından çalışanın hesabına çift taraflı defterle ödenir; para yaratılmaz.
import { z } from 'zod'

export const OCCUPATIONS = [
  'LAWYER',
  'JOURNALIST',
  'BUSINESSPERSON',
  'ENGINEER',
  'FINANCE',
  'MANAGER',
  'SPORTS_MANAGER',
  'POLITICIAN',
  'DIPLOMAT',
  'ACADEMIC',
  'SECURITY',
  'PUBLIC_ADMIN',
] as const
export type Occupation = (typeof OCCUPATIONS)[number]

export const OCCUPATION_INFO: Record<Occupation, { name: string; icon: string }> = {
  LAWYER: { name: 'Avukat', icon: 'scale-balance' },
  JOURNALIST: { name: 'Gazeteci', icon: 'newspaper-variant-outline' },
  BUSINESSPERSON: { name: 'İş İnsanı', icon: 'briefcase-outline' },
  ENGINEER: { name: 'Mühendis', icon: 'cog-outline' },
  FINANCE: { name: 'Finans Uzmanı', icon: 'finance' },
  MANAGER: { name: 'Yönetici', icon: 'account-tie-outline' },
  SPORTS_MANAGER: { name: 'Spor Yöneticisi', icon: 'soccer' },
  POLITICIAN: { name: 'Siyasetçi', icon: 'bullhorn-outline' },
  DIPLOMAT: { name: 'Diplomat', icon: 'handshake-outline' },
  ACADEMIC: { name: 'Akademisyen', icon: 'school-outline' },
  SECURITY: { name: 'Güvenlik Görevlisi', icon: 'shield-account-outline' },
  PUBLIC_ADMIN: { name: 'Kamu Yöneticisi', icon: 'bank-outline' },
}

/** Maaş dönemi: maaş her 24 saatte bir, dönem sonunda ödenir. */
export const SALARY_PERIOD_HOURS = 24
export const SALARY_MIN = 1
export const SALARY_MAX = 10_000
/** Ödeme günü işverenin bakiyesi yetmezse borç birikir; art arda bu kadar ödenemezse sözleşme kendiliğinden sona erer. */
export const MAX_MISSED_PAYMENTS = 3
/** İşverenin verdiği iş teklifinin geçerlilik süresi. */
export const JOB_OFFER_TTL_DAYS = 3
/** Sözleşme süresi (gün). null = süresiz. */
export const CONTRACT_MAX_DAYS = 90
export const MAX_OPEN_LISTINGS_PER_EMPLOYER = 10
export const MAX_ACTIVE_EMPLOYEES_PER_EMPLOYER = 30
export const MAX_PENDING_JOB_APPLICATIONS = 5
/** Değerlendirme yazabilmek için sözleşmenin en az bu kadar sürmüş olması gerekir (sahte puanlamayı zorlaştırır). */
export const REVIEW_MIN_CONTRACT_HOURS = 24

export const EMPLOYER_TYPES = ['PLAYER', 'DYNASTY', 'COMPANY'] as const
export type EmployerType = (typeof EMPLOYER_TYPES)[number]

export const LISTING_STATUS_INFO = { OPEN: 'Açık', CLOSED: 'Kapandı', FILLED: 'Kadro doldu' } as const
export type ListingStatus = keyof typeof LISTING_STATUS_INFO

export const JOB_APPLICATION_STATUS_INFO = {
  PENDING: 'Değerlendiriliyor',
  OFFERED: 'Teklif verildi',
  ACCEPTED: 'İşe başladı',
  REJECTED: 'Reddedildi',
  DECLINED: 'Teklif reddedildi',
  WITHDRAWN: 'Geri çekildi',
  EXPIRED: 'Süresi doldu',
} as const
export type JobApplicationStatus = keyof typeof JOB_APPLICATION_STATUS_INFO

export const CONTRACT_END_INFO = {
  RESIGNED: 'İstifa etti',
  FIRED: 'İşten çıkarıldı',
  EXPIRED: 'Sözleşme süresi doldu',
  UNPAID: 'Maaş ödenmediği için sona erdi',
  EMPLOYER_DISSOLVED: 'İşveren kurum dağıldı',
  REPLACED: 'Yeni işe geçti',
} as const
export type ContractEndReason = keyof typeof CONTRACT_END_INFO

// ----------------------------------------------------------------------------
// Doğrulama şemaları
// ----------------------------------------------------------------------------

export const occupationSchema = z.enum(OCCUPATIONS, { error: 'Meslek seçin' })
export const jobTitleSchema = z.string({ error: 'Pozisyon adı gerekli' }).trim().min(3, 'Pozisyon adı en az 3 karakter olmalı').max(60, 'Pozisyon adı en fazla 60 karakter olabilir')
export const salarySchema = z
  .number({ error: 'Günlük maaş gerekli' })
  .int('Maaş tam sayı olmalı')
  .min(SALARY_MIN, `Maaş en az ${SALARY_MIN} ak olmalı`)
  .max(SALARY_MAX, `Günlük maaş en fazla ${SALARY_MAX.toLocaleString('tr-TR')} ak olabilir`)

export const createListingSchema = z
  .object({
    employerType: z.enum(EMPLOYER_TYPES, { error: 'İşveren seçin' }),
    dynastyId: z.uuid('Geçersiz hanedan').optional(),
    companyId: z.uuid('Geçersiz şirket').optional(),
    occupation: occupationSchema,
    title: jobTitleSchema,
    description: z.string().trim().max(1000, 'Açıklama en fazla 1000 karakter olabilir').optional().default(''),
    dailySalary: salarySchema,
    openings: z.number({ error: 'Kadro sayısı gerekli' }).int().min(1, 'En az 1 kişilik kadro').max(20, 'En fazla 20 kişilik kadro'),
    durationDays: z.number().int().min(1, 'Süre en az 1 gün').max(CONTRACT_MAX_DAYS, `Süre en fazla ${CONTRACT_MAX_DAYS} gün`).nullable().optional().default(null),
  })
  .refine((v) => v.employerType !== 'DYNASTY' || !!v.dynastyId, { message: 'Hanedan seçin', path: ['dynastyId'] })
  .refine((v) => v.employerType !== 'COMPANY' || !!v.companyId, { message: 'Şirket seçin', path: ['companyId'] })
export type CreateListingInput = z.input<typeof createListingSchema>

export const jobApplySchema = z.object({ message: z.string().trim().max(500, 'Mesaj en fazla 500 karakter olabilir').optional().default('') })

export const offerSchema = z.object({ note: z.string().trim().max(280, 'Not en fazla 280 karakter olabilir').optional().default('') })

export const promoteSchema = z
  .object({
    title: jobTitleSchema.optional(),
    dailySalary: salarySchema.optional(),
  })
  .refine((v) => v.title !== undefined || v.dailySalary !== undefined, 'Yeni pozisyon adı veya maaş girin')
export type PromoteInput = z.infer<typeof promoteSchema>

export const fireSchema = z.object({ reason: z.string({ error: 'Gerekçe gerekli' }).trim().min(3, 'Gerekçe en az 3 karakter olmalı').max(280, 'Gerekçe en fazla 280 karakter olabilir') })

export const reviewSchema = z.object({
  rating: z.number({ error: 'Puan seçin' }).int().min(1, 'Puan 1-5 arası').max(5, 'Puan 1-5 arası'),
  comment: z.string().trim().max(280, 'Yorum en fazla 280 karakter olabilir').optional().default(''),
})
export type ReviewInput = z.input<typeof reviewSchema>

// ----------------------------------------------------------------------------
// API tipleri
// ----------------------------------------------------------------------------

export interface EmployerRefDto {
  type: EmployerType
  id: string
  name: string
  emblem: number
  /** Eski çalışanların ortalama puanı (değerlendirme yoksa null) */
  rating: number | null
  reviewCount: number
}

export interface JobListingDto {
  id: string
  employer: EmployerRefDto
  occupation: Occupation
  title: string
  description: string
  dailySalary: string
  openings: number
  filled: number
  durationDays: number | null
  status: ListingStatus
  createdBy: { id: string; username: string } | null
  createdAt: string
  /** Görüntüleyen oyuncunun bu ilana başvurusu (varsa) */
  myApplication: { id: string; status: JobApplicationStatus } | null
  /** Görüntüleyen oyuncu bu ilanı yönetebilir mi */
  canManage: boolean
  pendingApplications: number | null
}

export interface JobApplicationDto {
  id: string
  listing: { id: string; title: string; occupation: Occupation; dailySalary: string; durationDays: number | null; employer: EmployerRefDto }
  applicant: { id: string; username: string; avatar: number; citizenNo: number; reputation: number; experienceDays: number }
  message: string
  status: JobApplicationStatus
  offerNote: string
  offerExpiresAt: string | null
  createdAt: string
}

export interface ContractDto {
  id: string
  employer: EmployerRefDto
  employee: { id: string; username: string; avatar: number }
  occupation: Occupation
  title: string
  dailySalary: string
  startedAt: string
  endsAt: string | null
  nextPayAt: string | null
  /** Ödenemeyen birikmiş maaş */
  owed: string
  missedPayments: number
  totalPaid: string
  status: 'ACTIVE' | 'ENDED'
  endedAt: string | null
  endReason: ContractEndReason | null
  canReview: boolean
  /** Görüntüleyen işveren tarafıysa true (terfi/çıkarma yetkisi) */
  canManage: boolean
}

export interface CareerEventDto {
  id: string
  kind: 'HIRED' | 'PROMOTED' | 'SALARY_RAISED' | 'PAID' | 'PAYMENT_MISSED' | 'ENDED'
  text: string
  createdAt: string
}

export interface MyCareerDto {
  contract: ContractDto | null
  events: CareerEventDto[]
  applications: JobApplicationDto[]
  history: ContractDto[]
}

export interface CareerHistoryEntryDto {
  occupation: Occupation
  title: string
  employer: { type: EmployerType; id: string; name: string }
  startedAt: string
  endedAt: string | null
  endReason: ContractEndReason | null
}

export interface PublicCareerDto {
  current: CareerHistoryEntryDto | null
  history: CareerHistoryEntryDto[]
  /** Meslek başına toplam deneyim (gün) */
  experience: Array<{ occupation: Occupation; days: number }>
}

export interface EmployerDashboardDto {
  /** İlan açabileceği işveren kimlikleri (kendisi + işe alım yetkisi olduğu hanedan) */
  employers: Array<{ type: EmployerType; id: string; name: string }>
  listings: JobListingDto[]
  employees: ContractDto[]
}

export interface EmployerReviewDto {
  id: string
  rating: number
  comment: string
  reviewer: { id: string; username: string; avatar: number }
  occupation: Occupation
  title: string
  createdAt: string
}
