// Oturum durumu: uygulama açılışında kayıtlı token ile oturum geri yüklenir.
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { AuthTokens, LoginInput, MeDto, PlayerProfileDto, RegisterInput, SessionUser } from '@hanedan/shared'
import { ApiError, api, refreshSession, saveTokens, setSessionLostHandler } from './api'

type Status = 'loading' | 'signedOut' | 'signedIn'

interface SessionValue {
  status: Status
  user: SessionUser | null
  profile: PlayerProfileDto | null
  /** Açılışta sunucuya ulaşılamadıysa gösterilecek hata */
  bootError: string | null
  login: (input: LoginInput) => Promise<void>
  register: (input: RegisterInput) => Promise<void>
  logout: () => Promise<void>
  logoutAll: () => Promise<void>
  reload: () => Promise<void>
  setProfile: (p: PlayerProfileDto) => void
  retryBoot: () => void
}

const Ctx = createContext<SessionValue | null>(null)

export function SessionProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>('loading')
  const [me, setMe] = useState<MeDto | null>(null)
  const [bootError, setBootError] = useState<string | null>(null)
  const [bootKey, setBootKey] = useState(0)

  const signOutLocal = useCallback(async () => {
    await saveTokens(null)
    setMe(null)
    setStatus('signedOut')
  }, [])

  useEffect(() => {
    setSessionLostHandler(() => void signOutLocal())
    return () => setSessionLostHandler(null)
  }, [signOutLocal])

  // Açılış: kayıtlı yenileme token'ı varsa oturumu geri yükle
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      setBootError(null)
      const ok = await refreshSession()
      if (cancelled) return
      if (!ok) {
        setStatus('signedOut')
        return
      }
      try {
        const data = await api.get<MeDto>('/players/me')
        if (cancelled) return
        setMe(data)
        setStatus('signedIn')
      } catch (e) {
        if (cancelled) return
        if (e instanceof ApiError && e.status === 0) setBootError(e.message)
        setStatus('signedOut')
      }
    })()
    return () => {
      cancelled = true
    }
  }, [bootKey])

  const afterAuth = useCallback(async (res: { user: SessionUser; tokens: AuthTokens }) => {
    await saveTokens(res.tokens)
    const data = await api.get<MeDto>('/players/me')
    setMe(data)
    setStatus('signedIn')
  }, [])

  const value = useMemo<SessionValue>(
    () => ({
      status,
      user: me?.user ?? null,
      profile: me?.profile ?? null,
      bootError,
      login: async (input) => afterAuth(await api.post('/auth/login', input, { auth: false })),
      register: async (input) => afterAuth(await api.post('/auth/register', input, { auth: false })),
      logout: async () => {
        await api.post('/auth/logout').catch(() => {})
        await signOutLocal()
      },
      logoutAll: async () => {
        await api.post('/auth/logout-all')
        await signOutLocal()
      },
      reload: async () => setMe(await api.get<MeDto>('/players/me')),
      setProfile: (p) => setMe((m) => (m ? { ...m, profile: p } : m)),
      retryBoot: () => setBootKey((k) => k + 1),
    }),
    [status, me, bootError, afterAuth, signOutLocal],
  )

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useSession() {
  const v = useContext(Ctx)
  if (!v) throw new Error('useSession, SessionProvider içinde kullanılmalı')
  return v
}
