import { router } from 'expo-router'
import { useState } from 'react'
import { View } from 'react-native'
import { ROADMAP, type WorldEventDto, type WorldStatsDto } from '@hanedan/shared'
import { WorldEventRow } from '@/components/Lists'
import { NavRow } from '@/components/Dynasty'
import { Roadmap } from '@/components/Roadmap'
import { Button, Card, Divider, EmptyState, ErrorState, Loading, Screen, SectionHeader, T } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { useApi } from '@/lib/useApi'
import { useRealtime, useRealtimeEvent } from '@/lib/realtime'
import { colors, space } from '@/theme'

const PAGE = 20

export default function World() {
  const stats = useApi<WorldStatsDto>('/world/stats')
  const agenda = useApi<WorldEventDto[]>(`/world/agenda?limit=${PAGE}`)
  const [more, setMore] = useState<WorldEventDto[]>([])
  const [end, setEnd] = useState(false)
  const [busy, setBusy] = useState(false)
  const [moreError, setMoreError] = useState<string | null>(null)
  const rt = useRealtime()
  // Yeni olay canlı olarak gündemin başına eklenir
  useRealtimeEvent('world:event', (p) => {
    agenda.setData((d) => (d && !d.some((x) => x.id === p.event.id) ? [p.event, ...d] : d))
  })
  const online = rt.status === 'online' && rt.online != null ? rt.online : stats.data?.onlineNow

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
              ['Çevrimiçi', online ?? '—'],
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
        <T variant="caption" testID="world-online-note">
          {rt.status === 'online' ? 'Çevrimiçi sayısı ve gündem canlı güncellenir.' : 'Canlı bağlantı yok; sayılar son yenilemedeki değerlerdir.'}
        </T>
      </Card>

      <SectionHeader title="Sohbet" />
      <Card testID="chat-card">
        <NavRow icon="earth" title="Genel sohbet" text="Bütün vatandaşlarla konuş" onPress={() => router.push('/sohbet/global')} testID="nav-global-chat" />
        <Divider />
        <NavRow
          icon="forum-outline"
          title="Sohbetler ve özel mesajlar"
          text="Hanedan, şirket, parti ve özel mesajlaşma"
          badge={rt.dmUnread || undefined}
          onPress={() => router.push('/sohbetler')}
          testID="nav-chats"
        />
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
      <Card testID="institutions">
        <NavRow icon="newspaper-variant-outline" title="Medya" text={`Gazete, televizyon, haber siteleri${stats.data ? ` · ${stats.data.outlets} kuruluş` : ''}`} onPress={() => router.push('/medya')} testID="nav-media" />
        <Divider />
        <NavRow icon="soccer" title="Spor" text={`Kulüpler, ligler, transferler${stats.data ? ` · ${stats.data.clubs} kulüp` : ''}`} onPress={() => router.push('/spor')} testID="nav-sports" />
        <Divider />
        <NavRow icon="vote-outline" title="Siyaset" text={`Partiler, seçimler, meclis, hükümet${stats.data ? ` · ${stats.data.parties} parti` : ''}`} onPress={() => router.push('/siyaset')} testID="nav-politics" />
      </Card>
      <Roadmap
        items={[
          { icon: 'scale-balance', title: 'Yargı Konseyi Başkanı', text: 'Bağımsız yargı makamı; yargı sistemiyle birlikte açılır.', phase: ROADMAP.justice! },
          { icon: 'gavel', title: 'Yargı', text: 'Davalar, deliller, kararlar ve temyiz.', phase: ROADMAP.justice! },
          { icon: 'handshake-outline', title: 'Diplomasi', text: 'İttifaklar, anlaşmalar, ambargolar.', phase: ROADMAP.diplomacy! },
          { icon: 'trophy-outline', title: 'Sıralamalar ve tarih arşivi', text: 'Sezon şampiyonları ve dünya tarihi.', phase: ROADMAP.seasons! },
        ]}
      />
    </Screen>
  )
}
