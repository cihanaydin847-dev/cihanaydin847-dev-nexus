import { useState } from 'react'
import { View } from 'react-native'
import { ROADMAP, type WorldEventDto, type WorldStatsDto } from '@hanedan/shared'
import { WorldEventRow } from '@/components/Lists'
import { Roadmap } from '@/components/Roadmap'
import { Button, Card, Divider, EmptyState, ErrorState, Loading, Screen, SectionHeader, T } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { useApi } from '@/lib/useApi'
import { colors, space } from '@/theme'

const PAGE = 20

export default function World() {
  const stats = useApi<WorldStatsDto>('/world/stats')
  const agenda = useApi<WorldEventDto[]>(`/world/agenda?limit=${PAGE}`)
  const [more, setMore] = useState<WorldEventDto[]>([])
  const [end, setEnd] = useState(false)
  const [busy, setBusy] = useState(false)
  const [moreError, setMoreError] = useState<string | null>(null)

  const all = [...(agenda.data ?? []), ...more]
  const reload = async () => {
    setMore([])
    setEnd(false)
    await Promise.all([stats.reload(), agenda.reload()])
  }
  async function loadMore() {
    const last = all[all.length - 1]
    if (!last) return
    setBusy(true)
    try {
      const page = await api.get<WorldEventDto[]>(`/world/agenda?limit=${PAGE}&before=${last.id}`)
      setMore((m) => [...m, ...page])
      if (page.length < PAGE) setEnd(true)
      setMoreError(null)
    } catch (e) {
      setMoreError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Screen refreshing={agenda.refreshing} onRefresh={reload} testID="world-screen">
      <T variant="title" style={{ paddingTop: space.sm }}>
        Dünya
      </T>
      <Card>
        {stats.data ? (
          <View style={{ flexDirection: 'row' }}>
            {[
              ['Vatandaş', stats.data.citizens],
              ['Son 5 dk aktif', stats.data.onlineNow ?? 0],
              ['Hanedan', stats.data.dynasties],
              ['Şirket', stats.data.companies],
            ].map(([l, v]) => (
              <View key={l as string} style={{ flex: 1, alignItems: 'center', gap: 2 }}>
                <T variant="number" style={{ fontSize: 18 }}>
                  {String(v)}
                </T>
                <T variant="caption" numberOfLines={1}>
                  {l as string}
                </T>
              </View>
            ))}
          </View>
        ) : stats.error ? (
          <T variant="caption" style={{ color: colors.danger }}>{stats.error}</T>
        ) : (
          <Loading />
        )}
        <T variant="caption">“Son 5 dk aktif”, son beş dakikada uygulamayı kullanan vatandaşlardır. Anlık çevrimiçi durumu Aşama {ROADMAP.realtime} ile gelecek.</T>
      </Card>

      <SectionHeader title="Dünya gündemi" />
      <Card testID="world-agenda">
        {agenda.loading && !agenda.data ? (
          <Loading />
        ) : agenda.error && !agenda.data ? (
          <ErrorState message={agenda.error} onRetry={agenda.reload} />
        ) : all.length === 0 ? (
          <EmptyState icon="earth" title="Gündem sessiz" />
        ) : (
          all.map((e, i) => (
            <View key={e.id}>
              {i > 0 ? <Divider /> : null}
              <WorldEventRow e={e} />
            </View>
          ))
        )}
        {moreError ? <T variant="caption" style={{ color: colors.danger }}>{moreError}</T> : null}
        {agenda.data && agenda.data.length === PAGE && !end ? <Button title="Daha fazla göster" variant="ghost" onPress={loadMore} loading={busy} /> : null}
      </Card>

      <SectionHeader title="Kurumlar" />
      <Roadmap
        items={[
          { icon: 'newspaper-variant-outline', title: 'Medya', text: 'Gazete, televizyon ve haber siteleri.', phase: ROADMAP.media! },
          { icon: 'vote-outline', title: 'Siyaset ve seçimler', text: 'Partiler, meclis, hükümet ve kanunlar.', phase: ROADMAP.politics! },
          { icon: 'town-hall', title: 'Devlet makamları', text: 'Vali, Meclis Başkanı, Merkez Bankası Başkanı…', phase: ROADMAP.politics! },
          { icon: 'gavel', title: 'Yargı', text: 'Davalar, deliller, kararlar ve temyiz.', phase: ROADMAP.justice! },
          { icon: 'soccer', title: 'Spor', text: 'Kulüpler, ligler, transferler.', phase: ROADMAP.sports! },
          { icon: 'handshake-outline', title: 'Diplomasi', text: 'İttifaklar, anlaşmalar, ambargolar.', phase: ROADMAP.diplomacy! },
          { icon: 'trophy-outline', title: 'Sıralamalar ve tarih arşivi', text: 'Sezon şampiyonları ve dünya tarihi.', phase: ROADMAP.seasons! },
        ]}
      />
    </Screen>
  )
}
