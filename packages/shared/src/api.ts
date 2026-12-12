// API yanıt tipleri. Tutarlar bigint taşmasın diye string olarak gelir.
import type { Role, SeasonPhaseId } from './game.js'
import type { ArticleBriefDto } from './media.js'

export interface ApiErrorBody {
  error: { code: string; message: string; fields?: Record<string, string> }
}

export interface AuthTokens {
  accessToken: string
  refreshToken: string
  /** access token'ın bitiş zamanı (ISO) */
  accessExpiresAt: string
}

export interface SessionUser {
  id: string
  email: string
  role: Role
  createdAt: string
}

export interface PlayerProfileDto {
  id: string
  username: string
  avatar: number
  bio: string
  citizenNo: number
  citizenStatus: 'CITIZEN'
  joinedAt: string
  /** oyun içi kariyer süresi (gün) */
  careerDays: number
  prestige: number
  reputation: number
  loyalty: number
  /** Etkin iş sözleşmesindeki meslek adı */
  occupation: string | null
  /** Etkin iş sözleşmesindeki işveren */
  employer: string | null
  /** Etkin iş sözleşmesindeki pozisyon */
  jobTitle: string | null
  dynasty: { id: string; name: string; emblem: number; role: string; roleName: string } | null
  party: { id: string; name: string; abbreviation: string; color: string; role: 'CHAIR' | 'BOARD' | 'MEMBER' } | null
  /** Makam geçmişi (görevdekiler önce) */
  offices: Array<{ office: string; name: string; startedAt: string; endedAt: string | null; endReason: string | null; party: string | null }>
  /** Yönettiği ya da ortağı olduğu etkin şirketler (hisse oranı herkese açıktır) */
  companies: Array<{ id: string; name: string; sector: string; role: 'CEO' | 'MANAGER' | null; percent: string | null }>
  lastSeenAt: string
  /** Şu anda bağlı mı (Socket.IO bağlantısı) */
  online: boolean
}

export interface MeDto {
  user: SessionUser
  profile: PlayerProfileDto | null
}

export interface AccountDto {
  id: string
  number: string
  balance: string
}

export interface LedgerLineDto {
  id: string
  transactionId: string
  type: string
  description: string
  amount: string
  balanceAfter: string
  counterparty: string | null
  createdAt: string
}

export interface NotificationDto {
  id: string
  kind: string
  title: string
  body: string
  readAt: string | null
  createdAt: string
}

export interface WorldEventDto {
  id: string
  kind: string
  title: string
  body: string
  actor: { id: string; username: string; avatar: number } | null
  createdAt: string
}

export interface SeasonDto {
  id: string
  number: number
  startsAt: string
  endsAt: string
  day: number
  phase: { id: SeasonPhaseId; name: string; text: string }
}

export interface WorldStatsDto {
  citizens: number
  dynasties: number
  companies: number
  /** Etkin yayın kuruluşu ve spor kulübü sayısı */
  outlets: number
  clubs: number
  parties: number
  onlineNow: number | null
}

export interface TaskDto {
  id: string
  title: string
  text: string
  done: boolean
  /** Henüz geliştirilmemişse açılacağı aşama */
  lockedUntilPhase: number | null
  /** Görev uygulama içinde yapılabiliyorsa gidilecek ekran */
  route: string | null
}

export interface HomeDto {
  profile: PlayerProfileDto
  account: AccountDto
  season: SeasonDto
  recentTransactions: LedgerLineDto[]
  notifications: NotificationDto[]
  unreadNotifications: number
  agenda: WorldEventDto[]
  /** Son yayımlanan haberler (gerçek oyuncu kuruluşlarından) */
  latestNews: ArticleBriefDto[]
  stats: WorldStatsDto
  tasks: TaskDto[]
}
