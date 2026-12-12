import { router } from 'expo-router'
import { View } from 'react-native'
import { OFFICE_INFO, PARTY_ROLE_INFO, type PoliticsHomeDto } from '@hanedan/shared'
import { ElectionRow, PartyRow } from '@/components/Politics'
import { NavRow } from '@/components/Dynasty'
import { Banner, Button, Card, Divider, ErrorState, Loading, Row, Screen, SectionHeader, T } from '@/components/ui'
import { useApi, useRefreshOnFocus } from '@/lib/useApi'
import { useRealtimeEvent } from '@/lib/realtime'

export default function PoliticsHub() {
  const home = useApi<PoliticsHomeDto>('/politics')
  useRefreshOnFocus(home.reload, !!home.data)
  useRealtimeEvent('election:result', () => void home.reload())
  useRealtimeEvent('law:updated', () => void home.reload())

  if (home.loading && !home.data) return <Loading />
  if (home.error && !home.data) return <ErrorState message={home.error} onRetry={home.reload} />
  const h = home.data!
  const g = h.government

  return (
    <Screen edges={['bottom']} testID="politics-screen" refreshing={home.refreshing} onRefresh={() => void home.reload()}>
      <T variant="caption">
        Siyaseti yalnızca oyuncular yürütür. Makamlar seçimle ya da meclis oylamasıyla dolar; sahibi olmayan makam boş kalır. Oylar gizlidir, sonuçlar sunucuda sayılır. Bir oyuncu milletvekilliği dışında aynı anda tek yürütme makamı tutabilir.
      </T>
      {h.myOffices.length ? <Banner tone="success" text={`Görevlerin: ${h.myOffices.map((o) => OFFICE_INFO[o].name).join(', ')}`} testID="my-offices" /> : null}

      <SectionHeader title="Seçimler (bu sezon)" />
      <Card testID="elections">
        {h.elections.map((e, i) => (
          <View key={e.id}>
            {i > 0 ? <Divider /> : null}
            <ElectionRow e={e} />
          </View>
        ))}
        <T variant="caption">Takvim: adaylık 15–20. gün, oy verme 21–23. gün, sonuç 24. günün başında.</T>
      </Card>

      <SectionHeader title="Devlet" />
      <Card>
        <NavRow icon="gavel" title="Meclis" text={`${h.parliament.filled}/${h.parliament.total} sandalye dolu · ${h.parliament.openLaws} açık oylama`} onPress={() => router.push('/meclis')} testID="nav-parliament" />
        <Divider />
        <NavRow
          icon="account-star-outline"
          title="Hükümet ve makamlar"
          text={`Hükümet Başkanı: ${g.primeMinister?.username ?? 'boş'} · ${g.ministers} bakan`}
          onPress={() => router.push('/hukumet')}
          testID="nav-government"
        />
        <Divider />
        <Row label="Meclis Başkanı" value={g.speaker?.username ?? 'Boş'} />
        <Row label="Şehir Valisi" value={g.governor?.username ?? 'Boş'} />
        <Row label="Merkez Bankası Başkanı" value={g.centralBank?.username ?? 'Boş'} />
      </Card>

      <SectionHeader title="Partiler" />
      {h.myParty ? (
        <Card testID="my-party">
          <NavRow
            icon="flag-variant-outline"
            title={h.myParty.name}
            text={h.myParty.pending ? 'Üyelik başvurun inceleniyor' : PARTY_ROLE_INFO[h.myParty.role]}
            onPress={() => router.push(`/parti/${h.myParty!.id}`)}
            testID="nav-my-party"
          />
        </Card>
      ) : (
        <Button title="Parti kur" icon="plus" onPress={() => router.push('/parti-kur')} testID="go-found-party" />
      )}
      <Card testID="party-list">
        {h.parties.length ? (
          h.parties.map((p, i) => (
            <View key={p.id}>
              {i > 0 ? <Divider /> : null}
              <PartyRow p={p} />
            </View>
          ))
        ) : (
          <T variant="caption">Henüz parti yok. İlk partiyi sen kurabilirsin.</T>
        )}
      </Card>
    </Screen>
  )
}
