import { router } from 'expo-router'
import { useState } from 'react'
import { View } from 'react-native'
import { SPORTS_ROLE_INFO, SPORT_INFO, TRAIN_GAIN, TRAIN_COOLDOWN_HOURS, type ClubBriefDto, type LeagueBriefDto, type MySportsDto, type Sport } from '@hanedan/shared'
import { ClubRow, SPORT_OPTIONS, SportIcon } from '@/components/MediaSports'
import { Choice, NavRow } from '@/components/Dynasty'
import { Banner, Button, Card, Divider, EmptyState, ErrorState, Loading, Screen, SectionHeader, T } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { formatRelative } from '@/lib/format'
import { useApi, useRefreshOnFocus } from '@/lib/useApi'
import { Pressable } from 'react-native'
import { space } from '@/theme'

export default function SportsHub() {
  const mine = useApi<MySportsDto>('/sports/mine')
  const leagues = useApi<LeagueBriefDto[]>('/sports/leagues')
  const [sport, setSport] = useState<Sport | 'ALL'>('ALL')
  const clubs = useApi<ClubBriefDto[]>(`/sports/clubs?limit=30${sport !== 'ALL' ? `&sport=${sport}` : ''}`)
  const [trainMsg, setTrainMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [training, setTraining] = useState(false)
  const reload = () => Promise.all([mine.reload(), leagues.reload(), clubs.reload()])
  useRefreshOnFocus(reload, !!mine.data)

  if (mine.loading && !mine.data) return <Loading />
  if (mine.error && !mine.data) return <ErrorState message={mine.error} onRetry={mine.reload} />
  const m = mine.data!
  const athleteOf = m.clubs.find((c) => c.role === 'ATHLETE')
  const openTransfers = m.transfers.filter((t) => t.status === 'PROPOSED')

  async function train() {
    setTraining(true)
    setTrainMsg(null)
    try {
      const r = await api.post<{ form: number; gained: number }>('/sports/train')
      setTrainMsg({ ok: true, text: `Antrenman tamam: form ${r.form} (+${r.gained}).` })
      void mine.reload()
    } catch (e) {
      setTrainMsg({ ok: false, text: errorMessage(e) })
    } finally {
      setTraining(false)
    }
  }

  return (
    <Screen edges={['bottom']} testID="sports-screen" refreshing={mine.refreshing} onRefresh={() => void reload()}>
      <T variant="caption">
        Kulüpleri oyuncular kurar; başkan ve yönetim kurulu da sporcular da gerçek oyunculardır. Kadro otomatik doldurulmaz: boş pozisyonlar açıkça görünür ve takım gücünü düşürür. Maç sonuçları sunucuda açık bir formülle hesaplanır.
      </T>
      <Button title="Kulüp kur" icon="plus" onPress={() => router.push('/kulup-kur')} testID="go-found-club" />
      <Card>
        <NavRow icon="swap-horizontal" title="Transferler" text="Teklifler, onaylar, geçmiş" badge={openTransfers.length || undefined} onPress={() => router.push('/transferler')} testID="nav-transfers" />
      </Card>

      {athleteOf ? (
        <Card testID="athlete-card">
          <T variant="heading">Sporcusun: {athleteOf.name}</T>
          <T variant="caption">Antrenman formunu +{TRAIN_GAIN} artırır ({TRAIN_COOLDOWN_HOURS} saatte bir). Her maç gününde form 1 düşer.</T>
          {trainMsg ? <Banner tone={trainMsg.ok ? 'success' : 'danger'} text={trainMsg.text} testID={trainMsg.ok ? 'train-ok' : 'train-error'} /> : null}
          <Button title="Antrenman yap" variant="outline" icon="dumbbell" onPress={train} loading={training} testID="train" />
        </Card>
      ) : null}

      {m.boardInvites.length ? (
        <>
          <SectionHeader title="Yönetim kurulu davetleri" />
          <Card testID="board-invites">
            {m.boardInvites.map((c, i) => (
              <View key={c.id}>
                {i > 0 ? <Divider /> : null}
                <ClubRow c={c} right="Davet" testID="board-invite-club" />
              </View>
            ))}
          </Card>
        </>
      ) : null}

      <SectionHeader title="Kulüplerim" />
      <Card testID="my-clubs">
        {m.clubs.length ? (
          m.clubs.map((c, i) => (
            <View key={c.id}>
              {i > 0 ? <Divider /> : null}
              <ClubRow c={c} right={SPORTS_ROLE_INFO[c.role]} testID="my-club" />
            </View>
          ))
        ) : (
          <T variant="caption">Bir kulüpte görevin yok.</T>
        )}
        {m.fanOf.length ? (
          <>
            <Divider />
            <T variant="caption">Taraftarı olduğun: {m.fanOf.map((c) => c.name).join(', ')}</T>
          </>
        ) : null}
      </Card>

      <SectionHeader title="Ligler" />
      <Card testID="leagues">
        {leagues.data ? (
          leagues.data.map((l, i) => (
            <View key={l.id}>
              {i > 0 ? <Divider /> : null}
              <Pressable onPress={() => router.push(`/lig/${l.id}`)} style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: 8 }} accessibilityRole="button" testID={`league-${l.sport}`}>
                <SportIcon sport={l.sport} />
                <View style={{ flex: 1, gap: 2 }}>
                  <T variant="heading" numberOfLines={1}>
                    {l.name}
                  </T>
                  <T variant="caption">
                    {l.clubs} kulüp · {l.round}. hafta oynandı
                    {l.status === 'FINISHED' ? ` · şampiyon ${l.champion?.name ?? 'yok'}` : l.nextMatchdayAt ? ` · sonraki maç günü ${formatRelative(l.nextMatchdayAt)}` : ' · maç için en az 2 kulüp gerekir'}
                  </T>
                </View>
              </Pressable>
            </View>
          ))
        ) : leagues.error ? (
          <ErrorState message={leagues.error} onRetry={leagues.reload} />
        ) : (
          <Loading />
        )}
      </Card>
      <T variant="caption">Lig şampiyonu sezon sonunda belirlenir (prestij ve şampiyonluk sayısı). Para ödüllü turnuvalar ve sezon ödülleri Aşama 11'de gelecek.</T>

      <SectionHeader title="Kulüpler" />
      <Choice options={[{ value: 'ALL' as const, label: 'Tümü' }, ...SPORT_OPTIONS]} value={sport} onChange={setSport} testIDPrefix="sport-filter" />
      <Card testID="club-list">
        {clubs.loading && !clubs.data ? (
          <Loading />
        ) : clubs.error ? (
          <ErrorState message={clubs.error} onRetry={clubs.reload} />
        ) : clubs.data?.length ? (
          clubs.data.map((c, i) => (
            <View key={c.id}>
              {i > 0 ? <Divider /> : null}
              <ClubRow c={c} />
            </View>
          ))
        ) : (
          <EmptyState icon="soccer" title="Henüz kulüp yok" text={sport === 'ALL' ? 'İlk kulübü sen kurabilirsin.' : `${SPORT_INFO[sport].name} dalında kulüp yok.`} />
        )}
      </Card>
    </Screen>
  )
}
