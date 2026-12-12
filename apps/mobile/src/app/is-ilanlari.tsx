import { useEffect, useState } from 'react'
import { ScrollView, View } from 'react-native'
import type { JobListingDto, Occupation } from '@hanedan/shared'
import { ListingRow, OCCUPATION_OPTIONS } from '@/components/Career'
import { Choice } from '@/components/Dynasty'
import { Button, Card, Divider, EmptyState, ErrorState, Field, Loading, Screen } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'

const PAGE = 20
type Filter = Occupation | 'ALL'
const FILTERS: Array<{ value: Filter; label: string }> = [{ value: 'ALL', label: 'Tümü' }, ...OCCUPATION_OPTIONS]

export default function Listings() {
  const [query, setQuery] = useState('')
  const [occ, setOcc] = useState<Filter>('ALL')
  const [items, setItems] = useState<JobListingDto[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [more, setMore] = useState(false)
  const [busy, setBusy] = useState(false)

  async function load(offset: number) {
    setBusy(true)
    try {
      const q = query.trim()
      const rows = await api.get<JobListingDto[]>(`/careers/listings?limit=${PAGE}&offset=${offset}${occ !== 'ALL' ? `&occupation=${occ}` : ''}${q ? `&q=${encodeURIComponent(q)}` : ''}`)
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
    const t = setTimeout(() => void load(0), query ? 350 : 0)
    return () => clearTimeout(t)
  }, [query, occ])

  return (
    <Screen edges={['bottom']} testID="listings-screen" refreshing={busy && !!items} onRefresh={() => load(0)}>
      <Field label="Pozisyon ara" value={query} onChangeText={setQuery} placeholder="ör. Muhabir" maxLength={60} testID="listing-search" />
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <View style={{ paddingRight: 8 }}>
          <Choice options={FILTERS} value={occ} onChange={setOcc} testIDPrefix="occ" />
        </View>
      </ScrollView>
      {error && !items ? <ErrorState message={error} onRetry={() => load(0)} /> : null}
      {!items && !error ? <Loading /> : null}
      {items ? (
        items.length === 0 ? (
          <EmptyState
            icon="briefcase-off-outline"
            title={query || occ !== 'ALL' ? 'Eşleşen açık ilan yok' : 'Şu an açık iş ilanı yok'}
            text="İş ilanlarını yalnızca gerçek oyuncular ve hanedanlar açar. İşveren panelinden sen de ilan açabilirsin."
          />
        ) : (
          <Card>
            {items.map((l, i) => (
              <View key={l.id}>
                {i > 0 ? <Divider /> : null}
                <ListingRow l={l} />
              </View>
            ))}
          </Card>
        )
      ) : null}
      {more ? <Button title="Daha fazla göster" variant="ghost" onPress={() => load(items?.length ?? 0)} loading={busy} /> : null}
    </Screen>
  )
}
