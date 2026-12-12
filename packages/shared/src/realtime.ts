import { z } from 'zod'
import type { ArticleBriefDto } from './media.js'
import type { NotificationDto, SeasonDto, WorldEventDto } from './api.js'

// ----------------------------------------------------------------------------
// Sohbet
// ----------------------------------------------------------------------------

/** Sohbet kanalı türleri. Siyasi parti sohbetleri partilerle birlikte Aşama 9'da gelir. */
export const CHAT_KINDS = ['GLOBAL', 'DYNASTY', 'COMPANY', 'PARTY', 'DIRECT'] as const
export type ChatKind = (typeof CHAT_KINDS)[number]
export const CHAT_KIND_INFO: Record<ChatKind, { name: string; icon: string }> = {
  GLOBAL: { name: 'Genel sohbet', icon: 'earth' },
  DYNASTY: { name: 'Hanedan sohbeti', icon: 'shield-crown-outline' },
  PARTY: { name: 'Parti sohbeti', icon: 'flag-variant-outline' },
  COMPANY: { name: 'Şirket sohbeti', icon: 'office-building-outline' },
  DIRECT: { name: 'Özel mesaj', icon: 'message-text-outline' },
}

export const CHAT_MESSAGE_MAX = 500
/** Oyuncu başına: 10 saniyede en fazla 5 mesaj */
export const CHAT_RATE_WINDOW_SECONDS = 10
export const CHAT_RATE_MAX = 5
/** Bu kadar farklı oyuncu şikâyet edince mesaj otomatik gizlenir (inceleme yönetici panelinde, Aşama 12) */
export const CHAT_REPORT_HIDE_THRESHOLD = 3
export const CHAT_PAGE_SIZE = 50

/**
 * Kanal anahtarı (istemcinin gördüğü biçim):
 *  global · dynasty:<hanedanId> · company:<şirketId> · dm:<karşıOyuncuId>
 */
const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
export const CHAT_KEY_RE = new RegExp(`^(global|(dynasty|company|party|dm):${uuid})$`)
export const chatKeySchema = z.string().regex(CHAT_KEY_RE, 'Geçersiz sohbet kanalı')

export function parseChatKey(key: string): { kind: ChatKind; id: string | null } | null {
  if (!CHAT_KEY_RE.test(key)) return null
  if (key === 'global') return { kind: 'GLOBAL', id: null }
  const [p, id] = key.split(':') as [string, string]
  return { kind: p === 'dynasty' ? 'DYNASTY' : p === 'company' ? 'COMPANY' : p === 'party' ? 'PARTY' : 'DIRECT', id }
}

export const sendMessageSchema = z.object({
  body: z
    .string({ error: 'Mesaj gerekli' })
    .trim()
    .min(1, 'Boş mesaj gönderilemez')
    .max(CHAT_MESSAGE_MAX, `Mesaj en fazla ${CHAT_MESSAGE_MAX} karakter olabilir`),
  /** İstemcinin ürettiği tekil kimlik: aynı mesaj iki kez kaydedilmez */
  clientId: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/, 'Geçersiz mesaj kimliği'),
})
export type SendMessageInput = z.input<typeof sendMessageSchema>

export const markReadSchema = z.object({ lastId: z.string().regex(/^\d{1,19}$/, 'Geçersiz mesaj') })

export const REPORT_REASONS = ['SPAM', 'ABUSE', 'PERSONAL_DATA', 'ILLEGAL', 'OTHER'] as const
export type ReportReason = (typeof REPORT_REASONS)[number]
export const REPORT_REASON_INFO: Record<ReportReason, string> = {
  SPAM: 'Spam / reklam',
  ABUSE: 'Hakaret veya taciz',
  PERSONAL_DATA: 'Kişisel veri paylaşımı',
  ILLEGAL: 'Hukuka aykırı içerik',
  OTHER: 'Diğer',
}
export const reportSchema = z.object({
  reason: z.enum(REPORT_REASONS, { error: 'Şikâyet nedeni seçin' }),
  note: z.string().trim().max(280, 'Not en fazla 280 karakter olabilir').optional().default(''),
})

export const blockSchema = z.object({ username: z.string({ error: 'Oyuncu adı gerekli' }).trim().min(3, 'Oyuncu adı girin').max(32) })

export interface ChatSenderDto {
  id: string
  username: string
  avatar: number
}

export interface ChatMessageDto {
  /** Artan sayı (metin olarak) */
  id: string
  /** İzleyiciye göre kanal anahtarı */
  channel: string
  sender: ChatSenderDto
  /** Gizlenmiş mesajda boş */
  body: string
  hidden: null | 'DELETED' | 'REPORTED'
  mine: boolean
  createdAt: string
}

export interface ChatChannelDto {
  key: string
  kind: ChatKind
  title: string
  subtitle: string
  /** Özel mesajlarda karşı taraf */
  peer: (ChatSenderDto & { online: boolean }) | null
  lastMessage: { body: string; sender: string; createdAt: string } | null
  unread: number
  canPost: boolean
}

export interface ChatInfoDto {
  channel: ChatChannelDto
  messages: ChatMessageDto[]
  hasMore: boolean
  /** Engellediğin oyuncuların kimlikleri (canlı gelen mesajlar istemcide gizlenir; geçmiş sunucuda süzülür) */
  blocked: string[]
}

export interface BlockedPlayerDto {
  player: ChatSenderDto
  createdAt: string
}

// ----------------------------------------------------------------------------
// Socket.IO olayları (sunucu → istemci)
// ----------------------------------------------------------------------------

export interface ServerEvents {
  'notification:new': (p: { notification: NotificationDto; unread: number }) => void
  'chat:new_message': (p: { message: ChatMessageDto }) => void
  'chat:message_hidden': (p: { channel: string; id: string; reason: 'DELETED' | 'REPORTED' }) => void
  'world:event': (p: { event: WorldEventDto }) => void
  'economy:transaction': (p: { transactionId: string; type: string; description: string; amount: string; balance: string; accountKind: string }) => void
  'dynasty:member_joined': (p: { dynastyId: string; player: ChatSenderDto }) => void
  'dynasty:member_left': (p: { dynastyId: string; player: ChatSenderDto }) => void
  'company:share_changed': (p: { companyId: string; shares: number; pricePerShare: string; lastPrice: string | null }) => void
  'player:online': (p: { playerId: string; online: number }) => void
  'player:offline': (p: { playerId: string; online: number }) => void
  'season:phase_changed': (p: { season: SeasonDto }) => void
  'session:revoked': (p: { reason: string }) => void
  'media:article_published': (p: { article: ArticleBriefDto }) => void
  /** Seçimde oy kullanıldı: yalnızca katılım sayısı (oyların dağılımı sayımdan önce açıklanmaz) */
  'election:turnout': (p: { electionId: string; turnout: number }) => void
  /** Seçim sonuçlandı */
  'election:result': (p: { electionId: string }) => void
  /** Meclis oylaması değişti */
  'law:updated': (p: { lawId: string; status: string; yes: number; no: number; abstain: number }) => void
}

/** İstemci → sunucu: yeniden bağlanınca kaçırılan bildirimleri ister. */
export interface SyncRequest {
  /** Elindeki en yeni bildirim kimliği (yoksa son 20 bildirim) */
  notificationsAfter?: string | null
}
export interface SyncResponse {
  notifications: NotificationDto[]
  unread: number
  dmUnread: number
  online: number
}
