import { useLocalSearchParams } from 'expo-router'
import { useEffect, useState } from 'react'
import { View } from 'react-native'
import type { DynastyHistoryDto } from '@hanedan/shared'
import { HistoryRow } from '@/components/Dynasty'
import { Button, Card, Divider, EmptyState, ErrorState, Loading, Screen, T } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'

const PAGE = 25

export default function DynastyHistory() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const [items, setItems] = useState<DynastyHistoryDto[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [more, setMore] = useState(false)
  const [busy, setBusy] = useState(false)

  async function load(before?: string) {
    setBusy(true)
    try {
      const rows = await api.get<DynastyHistoryDto[]>(`/dynasties/${id}/history?limit=${PAGE}${before ? `&before=${before}` : ''}`)
      setItems((prev) => (before ? [...(prev ?? []), ...rows] : rows))
      setMore(rows.length === PAGE)
      setError(null)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    if (id) void load()
  }, [id])

  if (!items && error) return <ErrorState message={error} onRetry={() => load()} />
  if (!items) return <Loading />
  return (
    <Screen edges={['bottom']} testID="history-screen" refreshing={busy} onRefresh={() => load()}>
      <T variant="caption">Hanedan üyeleri tüm kayıtları görür; diğer vatandaşlar yalnızca kuruluş, reislik değişimi, transfer ve dağılış gibi kamuya açık olayları görür.</T>
      <Card>
        {items.length ? (
          items.map((e, i) => (
            <View key={e.id}>
              {i > 0 ? <Divider /> : null}
              <HistoryRow e={e} />
            </View>
          ))
        ) : (
          <EmptyState icon="book-open-page-variant-outline" title="Kayıt yok" />
        )}
      </Card>
      {more ? <Button title="Daha eski kayıtlar" variant="ghost" onPress={() => load(items[items.length - 1]?.id)} loading={busy} /> : null}
    </Screen>
  )
}
