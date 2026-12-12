import { useCallback, useEffect, useRef, useState } from 'react'
import { useFocusEffect } from 'expo-router'
import { api, errorMessage } from './api'

/** GET isteği için yükleniyor / hata / yenile durumu. */
export function useApi<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(!!path)
  const [refreshing, setRefreshing] = useState(false)
  const mounted = useRef(true)

  const load = useCallback(
    async (mode: 'initial' | 'refresh' = 'initial') => {
      if (!path) return
      if (mode === 'refresh') setRefreshing(true)
      else setLoading(true)
      try {
        const d = await api.get<T>(path)
        if (!mounted.current) return
        setData(d)
        setError(null)
      } catch (e) {
        if (mounted.current) setError(errorMessage(e))
      } finally {
        if (mounted.current) {
          setLoading(false)
          setRefreshing(false)
        }
      }
    },
    [path],
  )

  useEffect(() => {
    mounted.current = true
    void load()
    return () => {
      mounted.current = false
    }
  }, [load])

  // reload kimliği sabit kalmalı: efekt bağımlılıklarında kullanılınca döngü oluşturmasın
  const reload = useCallback(() => load('refresh'), [load])
  return { data, setData, error, loading, refreshing, reload }
}

/** Ekrana geri dönüldüğünde (alt ekrandan, sekmeden) veriyi tazeler; ilk yükleme sürerken tekrar istek atmaz. */
export function useRefreshOnFocus(reload: () => unknown, loaded: boolean) {
  const loadedRef = useRef(loaded)
  loadedRef.current = loaded
  const reloadRef = useRef(reload)
  reloadRef.current = reload
  useFocusEffect(
    useCallback(() => {
      if (loadedRef.current) void reloadRef.current()
    }, []),
  )
}
