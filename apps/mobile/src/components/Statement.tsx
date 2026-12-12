// Hesap dökümü: sayfalı işlem listesi
import { router } from 'expo-router'
import { useState } from 'react'
import { View } from 'react-native'
import type { LedgerLineDto } from '@hanedan/shared'
import { TransactionRow } from './Lists'
import { Button, Card, Divider, EmptyState, ErrorState, Loading, T } from './ui'
import { api, errorMessage } from '@/lib/api'
import { useApi } from '@/lib/useApi'
import { colors } from '@/theme'

/** Oyuncunun kendi hesap dökümü (ana ya da birikim), isteğe bağlı işlem türü süzgeciyle. */
export function useStatement(pageSize: number, opts: { kind?: 'main' | 'savings'; types?: string } = {}) {
  const base = `/bank/statement/${opts.kind ?? 'main'}?limit=${pageSize}${opts.types ? `&types=${opts.types}` : ''}`
  const first = useApi<LedgerLineDto[]>(base)
  const [more, setMore] = useState<LedgerLineDto[]>([])
  const [end, setEnd] = useState(false)
  const [busy, setBusy] = useState(false)
  const [moreError, setMoreError] = useState<string | null>(null)
  const items = [...(first.data ?? []), ...more]
  return {
    ...first,
    items,
    canLoadMore: !!first.data && first.data.length === pageSize && !end,
    busy,
    moreError,
    reload: async () => {
      setMore([])
      setEnd(false)
      await first.reload()
    },
    loadMore: async () => {
      const last = items[items.length - 1]
      if (!last) return
      setBusy(true)
      try {
        const page = await api.get<LedgerLineDto[]>(`${base}&before=${last.id}`)
        setMore((m) => [...m, ...page])
        if (page.length < pageSize) setEnd(true)
        setMoreError(null)
      } catch (e) {
        setMoreError(errorMessage(e))
      } finally {
        setBusy(false)
      }
    },
  }
}

export function StatementList({ st }: { st: ReturnType<typeof useStatement> }) {
  return (
    <Card testID="statement">
      {st.loading && !st.data ? (
        <Loading />
      ) : st.error && !st.data ? (
        <ErrorState message={st.error} onRetry={st.reload} />
      ) : st.items.length === 0 ? (
        <EmptyState icon="swap-horizontal" title="Henüz işlem yok" />
      ) : (
        st.items.map((tx, i) => (
          <View key={tx.id}>
            {i > 0 ? <Divider /> : null}
            <TransactionRow tx={tx} onPress={() => router.push(`/islem/${tx.transactionId}`)} />
          </View>
        ))
      )}
      {st.moreError ? <T variant="caption" style={{ color: colors.danger }}>{st.moreError}</T> : null}
      {st.canLoadMore ? <Button title="Daha fazla göster" variant="ghost" onPress={st.loadMore} loading={st.busy} /> : null}
    </Card>
  )
}
