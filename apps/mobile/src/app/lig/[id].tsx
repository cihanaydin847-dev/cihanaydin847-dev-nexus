import { useLocalSearchParams, useNavigation } from 'expo-router'
import { useEffect, useState } from 'react'
import { View } from 'react-native'
import { MATCHDAY_INTERVAL_HOURS, type LeagueDto } from '@hanedan/shared'
import { MatchRow, StandingsTable } from '@/components/MediaSports'
import { Choice } from '@/components/Dynasty'
import { Badge, Banner, Button, Card, EmptyState, ErrorState, Loading, Screen, SectionHeader, T } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { formatRelative } from '@/lib/format'
import { useApi, useRefreshOnFocus } from '@/lib/useApi'
import { space } from '@/theme'

export default function LeagueScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const nav = useNavigation()
  const l = useApi<LeagueDto>(`/sports/leagues/${id}`)
  const [club, setClub] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  useRefreshOnFocus(l.reload, !!l.data)
  useEffect(() => {
    if (l.data) nav.setOptions({ title: l.data.name })
    if (l.data?.viewer.registrableClubs[0] && !club) setClub(l.data.viewer.registrableClubs[0].id)
  }, [l.data, nav, club])

  if (l.loading && !l.data) return <Loading />
  if (l.error && !l.data) return <ErrorState message={l.error} onRetry={l.reload} />
  const d = l.data!

  async function register() {
    setBusy(true)
    setMsg(null)
    try {
      l.setData(await api.post<LeagueDto>(`/sports/leagues/${id}/register`, { clubId: club }))
      setMsg({ ok: true, text: 'Kulüp lige kaydoldu.' })
    } catch (e) {
      setMsg({ ok: false, text: errorMessage(e) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Screen edges={['bottom']} testID="league-screen" refreshing={l.refreshing} onRefresh={() => void l.reload()}>
      <Card gold>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
          <T variant="heading" style={{ flex: 1 }}>
            {d.name}
          </T>
          <Badge text={d.status === 'OPEN' ? 'Sürüyor' : 'Bitti'} tone={d.status === 'OPEN' ? 'success' : 'muted'} />
        </View>
        <T variant="caption">
          Sezon {d.seasonNumber} · {d.clubs} kulüp · {d.round} maç günü oynandı
          {d.nextMatchdayAt ? ` · sonraki maç günü ${formatRelative(d.nextMatchdayAt)}` : ''}
        </T>
        {d.champion ? <T variant="heading" testID="league-champion">🏆 Şampiyon: {d.champion.name}</T> : null}
        <T variant="caption">Maç günleri {MATCHDAY_INTERVAL_HOURS} saatte bir otomatik oynanır: kulüpler çember yöntemiyle eşleşir, sonuç kulüp güçlerine göre sunucuda hesaplanır. Tek sayıda kulüpte her hafta biri bay geçer. Sezon bitince lider şampiyon olur.</T>
      </Card>

      {d.viewer.registrableClubs.length ? (
        <Card testID="league-register-card">
          <T variant="label">Kulübünü kaydet</T>
          <Choice options={d.viewer.registrableClubs.map((c) => ({ value: c.id, label: c.name }))} value={club} onChange={setClub} testIDPrefix="league-club" />
          <Button title="Lige kaydol" onPress={register} loading={busy} testID="league-register" />
        </Card>
      ) : null}
      {msg ? <Banner tone={msg.ok ? 'success' : 'danger'} text={msg.text} testID={msg.ok ? 'league-ok' : 'league-error'} /> : null}

      <SectionHeader title="Puan durumu" />
      <Card>{d.standings.length ? <StandingsTable rows={d.standings} /> : <EmptyState icon="trophy-outline" title="Kayıtlı kulüp yok" text="Kulüp başkanları ve yönetim kurulları kulüplerini kaydedebilir." />}</Card>

      <SectionHeader title="Maçlar" />
      <Card testID="league-matches">{d.matches.length ? d.matches.map((m) => <MatchRow key={m.id} m={m} />) : <T variant="caption">Henüz maç oynanmadı{d.clubs < 2 ? ' (en az 2 kulüp gerekir)' : ''}.</T>}</Card>
    </Screen>
  )
}
