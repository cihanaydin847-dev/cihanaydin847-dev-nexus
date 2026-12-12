// HANEDAN SİSTEMİ — kurallar, yetki tablosu, doğrulama şemaları ve API tipleri.
// Yetki tablosu sunucuda uygulanır; istemci yalnızca hangi butonların gösterileceğini belirlemek için okur.
import { z } from 'zod'
import { AVATAR_COUNT } from './game.js'

/** Hanedan kurma harcı (Hazine'ye ödenir, para arzından çıkar). */
export const DYNASTY_FOUNDING_FEE = 5_000
/** Bir hanedanın en fazla üye sayısı. */
export const DYNASTY_MAX_MEMBERS = 50
/** Kendi isteğiyle hanedandan ayrılan oyuncunun başka hanedana başvurmadan önce beklemesi gereken süre. */
export const DYNASTY_REJOIN_COOLDOWN_HOURS = 24
/** Davetlerin geçerlilik süresi. */
export const DYNASTY_INVITE_TTL_DAYS = 7
/** Reis dışındaki kasa yetkililerinin 24 saatte yapabileceği toplam ödeme sınırı (kişi başı). */
export const DYNASTY_OFFICER_DAILY_PAYOUT_LIMIT = 20_000
/** Sadakat etkileri (0-100 ölçeği). */
export const LOYALTY_PENALTY_LEAVE = 5
export const LOYALTY_PENALTY_TRANSFER = 10

export const DYNASTY_ROLES = [
  'HEAD',
  'CONSUL',
  'ECONOMY_MINISTER',
  'MEDIA_MINISTER',
  'OPERATIONS_CHIEF',
  'DIPLOMACY_CHIEF',
  'BANNER_LORD',
  'MEMBER',
] as const
export type DynastyRole = (typeof DYNASTY_ROLES)[number]

export const DYNASTY_ROLE_INFO: Record<DynastyRole, { name: string; rank: number; max: number; text: string }> = {
  HEAD: { name: 'Hanedan Reisi', rank: 0, max: 1, text: 'Hanedanın sahibi. Tüm yetkilere sahiptir, reisliği devredebilir.' },
  CONSUL: { name: 'Konsül', rank: 1, max: 1, text: 'Reisin yardımcısı. Üyelik, kadro ve kasa işlerini yönetir.' },
  ECONOMY_MINISTER: { name: 'Ekonomi Bakanı', rank: 2, max: 1, text: 'Hanedan kasasından üyelere ödeme yapar, hanedan adına işe alım yapar.' },
  MEDIA_MINISTER: { name: 'Medya Bakanı', rank: 2, max: 1, text: 'Hanedanın tanıtım metnini ve sloganını düzenler.' },
  OPERATIONS_CHIEF: { name: 'Operasyon Sorumlusu', rank: 2, max: 1, text: 'Davet gönderir, başvuruları değerlendirir.' },
  DIPLOMACY_CHIEF: { name: 'Diplomasi Sorumlusu', rank: 2, max: 1, text: 'Davet gönderir. İttifak ve antlaşma yetkileri Aşama 10 ile açılır.' },
  BANNER_LORD: { name: 'Sancak Beyi', rank: 3, max: 5, text: 'Davet gönderir, başvuruları değerlendirir.' },
  MEMBER: { name: 'Hanedan Üyesi', rank: 4, max: DYNASTY_MAX_MEMBERS, text: 'Kasaya bağış yapabilir, hanedan bilgilerini görür.' },
}

export const DYNASTY_PERMISSIONS = [
  'INVITE', // davet gönderme / geri çekme
  'MANAGE_APPLICATIONS', // başvuru onaylama / reddetme
  'KICK', // kendinden düşük rütbeli üyeyi çıkarma
  'ASSIGN_ROLES', // kendinden düşük rütbelere görev atama
  'EDIT_PROFILE', // slogan, tanıtım, arma, katılım biçimi
  'EDIT_CHARTER', // iç yönetmelik
  'TREASURY_PAYOUT', // kasadan üyeye ödeme
  'OFFER_BONUS', // davete kasadan katılım primi ekleme
  'HIRE', // hanedan adına iş ilanı açma, işe alma, terfi ve işten çıkarma (maaşlar kasadan ödenir)
] as const
export type DynastyPermission = (typeof DYNASTY_PERMISSIONS)[number]

export const DYNASTY_PERMISSION_INFO: Record<DynastyPermission, string> = {
  INVITE: 'Davet gönderme',
  MANAGE_APPLICATIONS: 'Başvuruları değerlendirme',
  KICK: 'Üye çıkarma (alt rütbeler)',
  ASSIGN_ROLES: 'Görev atama (alt rütbeler)',
  EDIT_PROFILE: 'Tanıtım ve ayarları düzenleme',
  EDIT_CHARTER: 'İç yönetmeliği düzenleme',
  TREASURY_PAYOUT: 'Kasadan ödeme yapma',
  OFFER_BONUS: 'Davete katılım primi ekleme',
  HIRE: 'Hanedan adına işe alım ve maaşlı kadro yönetimi',
}

const ALL = [...DYNASTY_PERMISSIONS]
export const DYNASTY_ROLE_PERMISSIONS: Record<DynastyRole, readonly DynastyPermission[]> = {
  HEAD: ALL,
  CONSUL: ['INVITE', 'MANAGE_APPLICATIONS', 'KICK', 'ASSIGN_ROLES', 'EDIT_PROFILE', 'EDIT_CHARTER', 'TREASURY_PAYOUT', 'OFFER_BONUS', 'HIRE'],
  ECONOMY_MINISTER: ['TREASURY_PAYOUT', 'OFFER_BONUS', 'HIRE'],
  MEDIA_MINISTER: ['EDIT_PROFILE'],
  OPERATIONS_CHIEF: ['INVITE', 'MANAGE_APPLICATIONS'],
  DIPLOMACY_CHIEF: ['INVITE'],
  BANNER_LORD: ['INVITE', 'MANAGE_APPLICATIONS'],
  MEMBER: [],
}

export function dynastyCan(role: DynastyRole, perm: DynastyPermission) {
  return DYNASTY_ROLE_PERMISSIONS[role].includes(perm)
}

/** Bir yetkili yalnızca kendisinden kesin olarak düşük rütbedeki üyelere işlem yapabilir. */
export function outranks(actor: DynastyRole, target: DynastyRole) {
  return DYNASTY_ROLE_INFO[actor].rank < DYNASTY_ROLE_INFO[target].rank
}

/** Atanabilir görevler (reislik yalnızca devirle değişir). */
export const ASSIGNABLE_ROLES = DYNASTY_ROLES.filter((r) => r !== 'HEAD')

export const JOIN_POLICIES = ['OPEN', 'APPLICATION', 'INVITE_ONLY'] as const
export type JoinPolicy = (typeof JOIN_POLICIES)[number]
export const JOIN_POLICY_INFO: Record<JoinPolicy, { name: string; text: string }> = {
  OPEN: { name: 'Açık', text: 'Her vatandaş doğrudan katılabilir.' },
  APPLICATION: { name: 'Başvuru ile', text: 'Başvurular yetkililer tarafından değerlendirilir.' },
  INVITE_ONLY: { name: 'Yalnızca davetle', text: 'Başvuru kabul edilmez; yalnızca davet edilenler katılır.' },
}

// ----------------------------------------------------------------------------
// Doğrulama şemaları
// ----------------------------------------------------------------------------

export const dynastyNameSchema = z
  .string({ error: 'Hanedan adı gerekli' })
  .trim()
  .transform((v) => v.replace(/\s+/g, ' '))
  .pipe(
    z
      .string()
      .min(3, 'Hanedan adı en az 3 karakter olmalı')
      .max(32, 'Hanedan adı en fazla 32 karakter olabilir')
      .regex(/^[A-Za-zÇĞİÖŞÜçğıöşüÂâÎîÛû' -]+$/, 'Hanedan adında yalnızca harf, boşluk, kesme işareti ve tire kullanılabilir'),
  )

export const mottoSchema = z.string().trim().max(80, 'Slogan en fazla 80 karakter olabilir')
export const dynastyDescriptionSchema = z.string().trim().max(500, 'Tanıtım en fazla 500 karakter olabilir')
export const charterSchema = z.string().trim().max(2000, 'İç yönetmelik en fazla 2000 karakter olabilir')
export const emblemSchema = z.number({ error: 'Arma seçin' }).int().min(0).max(AVATAR_COUNT - 1)
export const joinPolicySchema = z.enum(JOIN_POLICIES, { error: 'Katılım biçimi seçin' })
export const dynastyRoleSchema = z.enum(DYNASTY_ROLES, { error: 'Geçersiz görev' })

/** Akçe tutarı: pozitif tam sayı. */
export const amountSchema = z
  .number({ error: 'Tutar gerekli' })
  .int('Tutar tam sayı olmalı')
  .min(1, 'Tutar en az 1 ak olmalı')
  .max(1_000_000_000, 'Tutar çok büyük')

/** Çift tıklamada aynı ödemenin iki kez yapılmaması için istemcinin ürettiği tekil anahtar. */
export const idempotencyKeySchema = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/, 'Geçersiz işlem anahtarı')

export const foundDynastySchema = z.object({
  name: dynastyNameSchema,
  emblem: emblemSchema,
  motto: mottoSchema.optional().default(''),
  joinPolicy: joinPolicySchema.optional().default('APPLICATION'),
})
export type FoundDynastyInput = z.input<typeof foundDynastySchema>

export const updateDynastySchema = z
  .object({
    emblem: emblemSchema.optional(),
    motto: mottoSchema.optional(),
    description: dynastyDescriptionSchema.optional(),
    charter: charterSchema.optional(),
    joinPolicy: joinPolicySchema.optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), 'Değiştirilecek bir alan yok')
export type UpdateDynastyInput = z.infer<typeof updateDynastySchema>

export const applySchema = z.object({ message: z.string().trim().max(280, 'Mesaj en fazla 280 karakter olabilir').optional().default('') })
export type ApplyInput = z.input<typeof applySchema>

export const inviteSchema = z.object({
  username: z.string({ error: 'Oyuncu adı gerekli' }).trim().min(3, 'Oyuncu adı en az 3 karakter olmalı').max(20, 'Oyuncu adı en fazla 20 karakter olabilir'),
  role: dynastyRoleSchema.refine((r) => r !== 'HEAD', 'Reislik davetle verilemez').optional().default('MEMBER'),
  bonus: z.number().int('Prim tam sayı olmalı').min(0, 'Prim negatif olamaz').max(1_000_000_000).optional().default(0),
  message: z.string().trim().max(280, 'Mesaj en fazla 280 karakter olabilir').optional().default(''),
})
export type InviteInput = z.input<typeof inviteSchema>

export const assignRoleSchema = z.object({
  role: dynastyRoleSchema.refine((r) => r !== 'HEAD', 'Reislik yalnızca devir ile değişir'),
})

export const depositSchema = z.object({ amount: amountSchema, idempotencyKey: idempotencyKeySchema })
export type DepositInput = z.infer<typeof depositSchema>

export const payoutSchema = z.object({
  profileId: z.uuid('Geçersiz üye'),
  amount: amountSchema,
  reason: z.string({ error: 'Açıklama gerekli' }).trim().min(3, 'Açıklama en az 3 karakter olmalı').max(120, 'Açıklama en fazla 120 karakter olabilir'),
  idempotencyKey: idempotencyKeySchema,
})
export type PayoutInput = z.infer<typeof payoutSchema>

export const transferHeadSchema = z.object({ profileId: z.uuid('Geçersiz üye') })

// ----------------------------------------------------------------------------
// API tipleri
// ----------------------------------------------------------------------------

export interface DynastySummaryDto {
  id: string
  name: string
  emblem: number
  motto: string
  joinPolicy: JoinPolicy
  memberCount: number
  prestige: number
  head: { id: string; username: string } | null
  foundedAt: string
}

export interface DynastyMemberDto {
  profileId: string
  username: string
  avatar: number
  role: DynastyRole
  joinedAt: string
  lastSeenAt: string
}

export interface DynastyDetailDto extends DynastySummaryDto {
  description: string
  charter: string
  status: 'ACTIVE' | 'DISSOLVED'
  founder: { id: string; username: string } | null
  members: DynastyMemberDto[]
}

export interface MyMembershipDto {
  role: DynastyRole
  joinedAt: string
  permissions: DynastyPermission[]
  treasury: { accountNumber: string; balance: string }
  /** Bugün (son 24 saat) kalan ödeme hakkı; reis için null (sınırsız) */
  payoutAllowanceLeft: string | null
  pendingApplications: number
}

export interface DynastyInviteDto {
  id: string
  dynasty: { id: string; name: string; emblem: number }
  invitee: { id: string; username: string; avatar: number }
  invitedBy: { id: string; username: string } | null
  role: DynastyRole
  bonus: string
  message: string
  /** Davet edilen başka bir hanedanın üyesiyse: transfer teklifi */
  isTransfer: boolean
  expiresAt: string
  createdAt: string
}

export interface DynastyApplicationDto {
  id: string
  dynasty: { id: string; name: string; emblem: number }
  applicant: { id: string; username: string; avatar: number; citizenNo: number; loyalty: number }
  message: string
  createdAt: string
}

export interface MyDynastyDto {
  dynasty: DynastyDetailDto | null
  membership: MyMembershipDto | null
  invites: DynastyInviteDto[]
  applications: DynastyApplicationDto[]
  /** Ayrıldıktan sonra yeni başvuru yapılabilecek zaman (yoksa null) */
  cooldownUntil: string | null
  foundingFee: number
}

export interface DynastyHistoryDto {
  id: string
  kind: string
  title: string
  body: string
  actor: { id: string; username: string; avatar: number } | null
  createdAt: string
}

export interface MembershipHistoryDto {
  dynasty: { id: string; name: string; emblem: number }
  role: DynastyRole
  joinedAt: string
  leftAt: string | null
  leaveReason: string | null
}
