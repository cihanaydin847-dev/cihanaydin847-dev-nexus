// API istemcisi: erişim token'ı bellekte, yenileme token'ı güvenli depoda tutulur.
// 401 alınınca token bir kez (tek uçuşta) yenilenir ve istek tekrarlanır.
import type { ApiErrorBody, AuthTokens } from '@hanedan/shared'
import { getRefreshToken, setRefreshToken } from './storage'

export const API_URL = (process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:3000').replace(/\/$/, '')

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly fields?: Record<string, string>,
  ) {
    super(message)
  }
}

let accessToken: string | null = null
let refreshing: Promise<boolean> | null = null
let onSessionLost: (() => void) | null = null

/** Oturum kalıcı olarak düştüğünde (yenileme başarısız) çağrılır. */
export function setSessionLostHandler(fn: (() => void) | null) {
  onSessionLost = fn
}

export async function saveTokens(tokens: AuthTokens | null) {
  accessToken = tokens?.accessToken ?? null
  await setRefreshToken(tokens?.refreshToken ?? null)
}

/** Soket bağlantısı için güncel erişim token'ı (yalnızca bellekte) */
export function getAccessToken() {
  return accessToken
}

export function hasAccessToken() {
  return !!accessToken
}

/** Kayıtlı yenileme token'ı ile yeni erişim token'ı alır. Başarısızsa oturum temizlenir. */
export function refreshSession(): Promise<boolean> {
  if (refreshing) return refreshing
  refreshing = (async () => {
    const refreshToken = await getRefreshToken()
    if (!refreshToken) return false
    try {
      const res = await fetch(`${API_URL}/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken }),
      })
      if (res.ok) {
        await saveTokens((await res.json()) as AuthTokens)
        return true
      }
      // Sunucu token'ı açıkça reddettiyse oturumu sil; geçici hatada token'ı koru
      if (res.status === 401 || res.status === 403) await saveTokens(null)
      return false
    } catch {
      return false
    }
  })().finally(() => {
    refreshing = null
  })
  return refreshing
}

type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE'

async function raw(method: Method, path: string, body?: unknown) {
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`
  return fetch(`${API_URL}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
}

export async function request<T>(method: Method, path: string, body?: unknown, opts: { auth?: boolean } = {}): Promise<T> {
  let res: Response
  try {
    res = await raw(method, path, body)
    if (res.status === 401 && opts.auth !== false) {
      const ok = await refreshSession()
      if (!ok) {
        onSessionLost?.()
        throw new ApiError(401, 'UNAUTHORIZED', 'Oturumunuzun süresi doldu. Lütfen yeniden giriş yapın.')
      }
      res = await raw(method, path, body)
    }
  } catch (e) {
    if (e instanceof ApiError) throw e
    throw new ApiError(0, 'NETWORK', 'Sunucuya ulaşılamıyor. İnternet bağlantınızı kontrol edip tekrar deneyin.')
  }
  if (res.status === 204) return undefined as T
  const data = (await res.json().catch(() => null)) as unknown
  if (!res.ok) {
    const err = (data as ApiErrorBody | null)?.error
    if (res.status === 401 && opts.auth !== false) onSessionLost?.()
    throw new ApiError(res.status, err?.code ?? 'ERROR', err?.message ?? 'İstek işlenemedi. Lütfen tekrar deneyin.', err?.fields)
  }
  return data as T
}

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T>(path: string, body?: unknown, opts?: { auth?: boolean }) => request<T>('POST', path, body ?? {}, opts),
  patch: <T>(path: string, body: unknown) => request<T>('PATCH', path, body),
  del: <T>(path: string) => request<T>('DELETE', path),
}

export function errorMessage(e: unknown) {
  return e instanceof ApiError ? e.message : 'Beklenmeyen bir hata oluştu.'
}
