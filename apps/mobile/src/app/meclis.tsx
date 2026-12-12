import { router } from 'expo-router'
import { StyleSheet, View } from 'react-native'
import { MAX_OPEN_LAWS_PER_MP, PARLIAMENT_SEATS, type ParliamentDto } from '@hanedan/shared'
import { LawRow, OfficeRow, PartyChip, PlayerLink } from '@/components/Politics'
import { Button, Card, Divider, EmptyState, ErrorState, Loading, Screen, SectionHeader, T } from '@/components/ui'
import { useRealtimeEvent } from '@/lib/realtime'
import { useApi, useRefreshOnFocus } from '@/lib/useApi'
import { colors, radius, space } from '@/theme'

export default function Parliament() {
  const p = useApi<ParliamentDto>('/politics/parliament')
  useRefreshOnFocus(p.reload, !!p.data)
  useRealtimeEvent('law:updated', () => void p.reload())
  useRealtimeEvent('election:result', () => void p.reload())

  if (p.loading && !p.data) return <Loading />
  if (p.error && !p.data) return <ErrorState message={p.error} onRetry={p.reload} />
  const d = p.data!
  const open = d.laws.filter((l) => l.status === 'VOTING')
  const past = d.laws.filter((l) => l.status !== 'VOTING')

  return (
    <Screen edges={['bottom']} testID="parliament-screen" refreshing={p.refreshing} onRefresh={() => void p.reload()}>
      <Card gold>
        <T variant="title">Meclis</T>
        <T variant="caption">
          {PARLIAMENT_SEATS} sandalye · {d.filled} dolu. Kanunlar dolu sandalyelerin salt çoğunluğuyla kabul edilir.
        </T>
        <View style={s.seats} testID="parliament-seats">
          {d.seats.map((seat, i) => (
            <View key={i} style={[s.seat, { backgroundColor: seat.party?.color ?? 'transparent', borderColor: seat.holder ? (seat.party?.color ?? colors.gold) : colors.border }]} accessibilityLabel={seat.holder ? `${seat.seatNo}. sandalye: ${seat.holder.username}` : `${i + 1}. sandalye boş`} />
          ))}
        </View>
        {d.parties.length ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
            {d.parties.map((x) => (
              <View key={x.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                <PartyChip p={x} />
                <T variant="caption">{x.seats}</T>
              </View>
            ))}
          </View>
        ) : (
          <T variant="caption" testID="parliament-empty">
            Meclis boş: henüz sonuçlanmış meclis seçimi yok. Sandalyeler sahte oyuncularla doldurulmaz; sezonun meclis seçimini bekleyin.
          </T>
        )}
      </Card>

      <OfficeRow o={d.speaker} />

      {d.viewer.isMp ? (
        <Button
          title={`Teklif ver (${d.viewer.openProposals}/${MAX_OPEN_LAWS_PER_MP} açık)`}
          icon="file-document-edit-outline"
          onPress={() => router.push('/kanun-teklif')}
          disabled={d.viewer.openProposals >= MAX_OPEN_LAWS_PER_MP}
          testID="propose-law"
        />
      ) : (
        <T variant="caption">Kanun teklifini yalnızca milletvekilleri verebilir ve oylayabilir.</T>
      )}

      <SectionHeader title={`Oylamadaki teklifler (${open.length})`} />
      <Card testID="laws-open">{open.length ? open.map((l) => <LawRow key={l.id} l={l} />) : <T variant="caption">Oylamada teklif yok.</T>}</Card>

      <SectionHeader title="Milletvekilleri" />
      <Card testID="mp-list">
        {d.seats.some((x) => x.holder) ? (
          d.seats.map((seat, i) =>
            seat.holder ? (
              <View key={i}>
                {i > 0 ? <Divider /> : null}
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: 4 }}>
                  <T variant="label" style={{ width: 24 }}>
                    {seat.seatNo}
                  </T>
                  <PartyChip p={seat.party} />
                  <PlayerLink p={seat.holder} />
                </View>
              </View>
            ) : null,
          )
        ) : (
          <EmptyState icon="seat-outline" title="Milletvekili yok" text="Meclis seçimi sonuçlandığında sandalyeler dolar." />
        )}
        {d.filled < d.total && d.filled > 0 ? <T variant="caption">{d.total - d.filled} sandalye boş (ara seçim yok, bir sonraki seçime kadar).</T> : null}
      </Card>

      <SectionHeader title={`Yürürlükteki kanunlar (${d.inForce.length})`} />
      <Card testID="laws-in-force">{d.inForce.length ? d.inForce.map((l) => <LawRow key={l.id} l={l} />) : <T variant="caption">Bu sezon kabul edilmiş kanun yok.</T>}</Card>

      {past.length ? (
        <>
          <SectionHeader title="Geçmiş teklifler" />
          <Card>
            {past.map((l) => (
              <LawRow key={l.id} l={l} />
            ))}
          </Card>
        </>
      ) : null}
    </Screen>
  )
}

const s = StyleSheet.create({
  seats: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginVertical: space.sm },
  seat: { width: 22, height: 22, borderRadius: radius.sm, borderWidth: 2 },
})
