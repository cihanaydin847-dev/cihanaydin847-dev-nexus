import { useEffect, useState } from 'react'
import { View } from 'react-native'
import type { DynastySummaryDto } from '@hanedan/shared'
import { DynastyListRow } from '@/components/Dynasty'
import { Button, Card, Divider, EmptyState, ErrorState, Field, Loading, Screen } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'

const PAGE = 20

export default function BrowseDynasties() {
  const [query, setQuery] = useState('')
  const [items, setItems] = useState<DynastySummaryDto[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [more, setMore] = useState(false)
  const [busy, setBusy] = useState(false)

  async function load(q: string, offset: number) {
    setBusy(true)
    try {
      const rows = await api.get<DynastySummaryDto[]>(`/dynasties?limit=${PAGE}&offset=${offset}${q ? `&q=${encodeURIComponent(q)}` : ''}`)
      setItems((prev) => (offset === 0 ? rows : [...(prev ?? []), ...rows]))
      setMore(rows.length === PAGE)
      setError(null)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    const t = setTimeout(() => void load(query.trim(), 0), query ? 350 : 0)
    return () => clearTimeout(t)
  }, [query])

  return (
    <Screen edges={['bottom']} testID="browse-screen" refreshing={busy && !!items} onRefresh={() => load(query.trim(), 0)}>
      <Field label="Hanedan ara" value={query} onChangeText={setQuery} placeholder="Hanedan adı" maxLength={32} testID="dynasty-search" />
      {error && !items ? <ErrorState message={error} onRetry={() => load(query.trim(), 0)} /> : null}
      {!items && !error ? <Loading /> : null}
      {items ? (
        items.length === 0 ? (
          <EmptyState
            icon="shield-off-outline"
            title={query ? 'Bu adla eşleşen hanedan yok' : 'Henüz hiç hanedan kurulmadı'}
            text={query ? undefined : 'İlk hanedanı kuran sen olabilirsin. Hanedanlar yalnızca gerçek oyuncular tarafından kurulur.'}
          />
        ) : (
          <Card>
            {items.map((d, i) => (
              <View key={d.id}>
                {i > 0 ? <Divider /> : null}
                <DynastyListRow d={d} />
              </View>
            ))}
          </Card>
        )
      ) : null}
      {more ? <Button title="Daha fazla göster" variant="ghost" onPress={() => load(query.trim(), items?.length ?? 0)} loading={busy} /> : null}
    </Screen>
  )
}
