// Gerçek zamanlı bağlantı (Socket.IO). Sunucu yalnızca doğrulanmış ve veritabanına yazılmış olayları yayınlar;
// istemci bu olaylarla ekranı günceller, hiçbir durumu kendisi değiştirmez. Bağlantı koparsa otomatik yeniden
// bağlanır ve "sync" ile kaçırdığı bildirimleri ve sayaçları alır.
import { router } from 'expo-router'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { io, type Socket } from 'socket.io-client'
import type { NotificationDto, ServerEvents, SyncResponse } from '@hanedan/shared'
import { API_URL, getAccessToken, refreshSession } from './api'
import { useSession } from './session'
import { Icon, T } from '@/components/ui'
import { colors, radius, space } from '@/theme'

type EventName = keyof ServerEvents
type Payload<E extends EventName> = Parameters<ServerEvents[E]>[0]
type Handler = (payload: unknown) => void
export type RealtimeStatus = 'idle' | 'connecting' | 'online' | 'offline'

interface RealtimeValue {
  status: RealtimeStatus
  /** Okunmamış bildirim sayısı (canlı) */
  unread: number
  setUnread: (n: number) => void
  /** Özel mesajlarda okunmamış toplam (canlı) */
  dmUnread: number
  /** Şu anda bağlı oyuncu sayısı */
  online: number | null
  /** Sayaçları sunucudan yeniden ister */
  refreshCounts: () => void
  subscribe: (event: EventName, h: Handler) => () => void
}

const Ctx = createContext<RealtimeValue | null>(null)

export function RealtimeProvider({ children }: { children: ReactNode }) {
  const { status: sessionStatus, profile, logout } = useSession()
  const active = sessionStatus === 'signedIn' && !!profile
  const playerId = profile?.id ?? null
  const [status, setStatus] = useState<RealtimeStatus>('idle')
  const [unread, setUnread] = useState(0)
  const [dmUnread, setDmUnread] = useState(0)
  const [online, setOnline] = useState<number | null>(null)
  const [toast, setToast] = useState<NotificationDto | null>(null)
  const socketRef = useRef<Socket | null>(null)
  const listeners = useRef(new Map<string, Set<Handler>>())
  const lastNotification = useRef<string | null>(null)
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const logoutRef = useRef(logout)
  logoutRef.current = logout

  const sync = useCallback(async () => {
    const s = socketRef.current
    if (!s?.connected) return
    try {
      const r = (await s.timeout(8000).emitWithAck('sync', { notificationsAfter: lastNotification.current })) as SyncResponse
      if (r.notifications.length) lastNotification.current = r.notifications[r.notifications.length - 1]!.id
      setUnread(r.unread)
      setDmUnread(r.dmUnread)
      setOnline(r.online)
    } catch {
      // Zaman aşımı: bir sonraki bağlantıda yeniden denenir
    }
  }, [])

  useEffect(() => {
    if (!active) {
      setStatus('idle')
      return
    }
    const s = io(API_URL, {
      path: '/socket.io',
      transports: ['websocket'],
      auth: (cb) => cb({ token: getAccessToken() ?? '' }),
      reconnectionDelay: 1000,
      reconnectionDelayMax: 10_000,
    })
    socketRef.current = s
    setStatus('connecting')
    s.on('connect', () => {
      setStatus('online')
      void sync()
    })
    s.on('disconnect', (reason) => {
      setStatus('offline')
      // Sunucu kesti (oturum kapatıldı) ise otomatik yeniden bağlanma yapılmaz
      if (reason === 'io server disconnect') return
    })
    s.on('connect_error', async (e) => {
      setStatus('offline')
      // Erişim token'ının süresi dolduysa yenileyip tekrar bağlan (ara katman hatasında otomatik deneme yoktur)
      if (e.message === 'UNAUTHORIZED') {
        if (await refreshSession()) setTimeout(() => s.connect(), 500)
      } else if (e.message === 'RATE_LIMITED') {
        setTimeout(() => s.connect(), 15_000)
      }
    })
    s.onAny((event: string, payload: unknown) => {
      for (const h of listeners.current.get(event) ?? []) h(payload)
    })
    s.on('notification:new', (p: Payload<'notification:new'>) => {
      lastNotification.current = p.notification.id
      setUnread(p.unread)
      setToast(p.notification)
      if (toastTimer.current) clearTimeout(toastTimer.current)
      toastTimer.current = setTimeout(() => setToast(null), 4500)
    })
    s.on('chat:new_message', (p: Payload<'chat:new_message'>) => {
      if (p.message.channel.startsWith('dm:') && p.message.sender.id !== playerId) setDmUnread((n) => n + 1)
    })
    s.on('player:online', (p: Payload<'player:online'>) => setOnline(p.online))
    s.on('player:offline', (p: Payload<'player:offline'>) => setOnline(p.online))
    s.on('session:revoked', () => void logoutRef.current())
    return () => {
      s.removeAllListeners()
      s.disconnect()
      socketRef.current = null
      if (toastTimer.current) clearTimeout(toastTimer.current)
    }
  }, [active, playerId, sync])

  const value = useMemo<RealtimeValue>(
    () => ({
      status,
      unread,
      setUnread,
      dmUnread,
      online,
      refreshCounts: () => void sync(),
      subscribe: (event, h) => {
        const set = listeners.current.get(event) ?? new Set()
        set.add(h)
        listeners.current.set(event, set)
        return () => void set.delete(h)
      },
    }),
    [status, unread, dmUnread, online, sync],
  )

  return (
    <Ctx.Provider value={value}>
      {children}
      {active ? <Overlay status={status} toast={toast} onToast={() => setToast(null)} /> : null}
    </Ctx.Provider>
  )
}

function Overlay({ status, toast, onToast }: { status: RealtimeStatus; toast: NotificationDto | null; onToast: () => void }) {
  const insets = useSafeAreaInsets()
  return (
    <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, { paddingTop: insets.top + 4 }]}>
      {status === 'offline' ? (
        <View style={s.offline} testID="realtime-offline">
          <Icon name="wifi-off" size={14} color={colors.text} />
          <T variant="caption" style={{ color: colors.text }}>
            Canlı bağlantı koptu, yeniden bağlanılıyor…
          </T>
        </View>
      ) : null}
      {toast ? (
        <Pressable
          style={s.toast}
          onPress={() => {
            onToast()
            router.push('/bildirimler')
          }}
          accessibilityRole="button"
          testID="toast"
        >
          <Icon name="bell-ring-outline" size={20} color={colors.goldBright} />
          <View style={{ flex: 1 }}>
            <T variant="heading" numberOfLines={1}>
              {toast.title}
            </T>
            <T variant="caption" numberOfLines={2}>
              {toast.body}
            </T>
          </View>
        </Pressable>
      ) : null}
    </View>
  )
}

export function useRealtime() {
  const v = useContext(Ctx)
  if (!v) throw new Error('useRealtime, RealtimeProvider içinde kullanılmalı')
  return v
}

/** Bir sunucu olayına abone olur (bileşen kapanınca abonelik biter). */
export function useRealtimeEvent<E extends EventName>(event: E, handler: (p: Payload<E>) => void) {
  const { subscribe } = useRealtime()
  const ref = useRef(handler)
  ref.current = handler
  useEffect(() => subscribe(event, (p) => ref.current(p as Payload<E>)), [event, subscribe])
}

const s = StyleSheet.create({
  offline: {
    alignSelf: 'center',
    flexDirection: 'row',
    gap: 6,
    alignItems: 'center',
    backgroundColor: colors.dangerDim,
    paddingHorizontal: space.md,
    paddingVertical: 4,
    borderRadius: radius.md,
  },
  toast: {
    marginHorizontal: space.md,
    marginTop: space.sm,
    flexDirection: 'row',
    gap: space.md,
    alignItems: 'center',
    padding: space.md,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.gold,
    backgroundColor: colors.surfaceHigh,
  },
})
