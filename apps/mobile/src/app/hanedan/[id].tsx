import { router, useLocalSearchParams } from 'expo-router'
import { useState } from 'react'
import { View } from 'react-native'
import { JOIN_POLICY_INFO, type DynastyDetailDto, type DynastyHistoryDto, type MyDynastyDto } from '@hanedan/shared'
import { DynastyHeader, HistoryRow, MemberRow } from '@/components/Dynasty'
import { Banner, Button, Card, Divider, EmptyState, ErrorState, Field, Loading, Screen, SectionHeader, T } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { formatDate, formatDateTime } from '@/lib/format'
import { useApi } from '@/lib/useApi'
import { useSession } from '@/lib/session'
import { colors, space } from '@/theme'

export default function DynastyPublic() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const d = useApi<DynastyDetailDto>(`/dynasties/${id}`)
  const mine = useApi<MyDynastyDto>('/dynasties/mine')
  const history = useApi<DynastyHistoryDto[]>(`/dynasties/${id}/history?limit=10`)
  const { reload: reloadSession } = useSession()
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)

  if (d.loading && !d.data) return <Loading />
  if (d.error && !d.data) return <ErrorState message={d.error} onRetry={d.reload} />
  if (!d.data) return null
  const dyn = d.data
  const my = mine.data
  const isMine = my?.dynasty?.id === dyn.id
  const pendingHere = my?.applications.some((a) => a.dynasty.id === dyn.id)

  async function apply() {
    setBusy(true)
    setError(null)
    try {
      const r = await api.post<{ joined: boolean }>(`/dynasties/${dyn.id}/apply`, { message })
      setDone(r.joined ? `${dyn.name} hanedanına katıldın.` : 'Başvurun gönderildi. Yetkililer değerlendirdiğinde bildirim alacaksın.')
      void d.reload()
      void mine.reload()
      void reloadSession()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  let action: React.ReactNode = null
  if (dyn.status === 'DISSOLVED') {
    action = <Banner tone="info" text="Bu hanedan dağılmış. Adı ve tarihi arşivde korunuyor." />
  } else if (isMine) {
    action = <Button title="Hanedan merkezine git" variant="outline" onPress={() => router.navigate('/hanedan')} />
  } else if (my?.dynasty) {
    action = <Banner tone="info" text="Zaten bir hanedanın üyesisin. Başka bir hanedana yalnızca o hanedanın transfer teklifiyle geçebilirsin." />
  } else if (dyn.joinPolicy === 'INVITE_ONLY') {
    action = <Banner tone="info" text="Bu hanedan yalnızca davetle üye kabul ediyor." />
  } else if (pendingHere) {
    action = <Banner tone="info" text="Bu hanedana bekleyen bir başvurun var." />
  } else if (my?.cooldownUntil) {
    action = <Banner tone="info" text={`Hanedandan ayrıldığın için ${formatDateTime(my.cooldownUntil)} tarihine kadar başvuru yapamazsın.`} />
  } else if (my) {
    action = (
      <View style={{ gap: space.md }}>
        {dyn.joinPolicy === 'APPLICATION' ? (
          <Field label="Başvuru mesajı (isteğe bağlı)" value={message} onChangeText={setMessage} maxLength={280} multiline placeholder="Kendini tanıt" testID="apply-message" />
        ) : null}
        <Button title={dyn.joinPolicy === 'OPEN' ? 'Hanedana katıl' : 'Başvur'} onPress={apply} loading={busy} testID="apply-button" />
      </View>
    )
  }

  return (
    <Screen edges={['bottom']} testID="dynasty-public-screen" refreshing={d.refreshing} onRefresh={d.reload}>
      <Card gold>
        <DynastyHeader d={dyn} />
        {dyn.description ? <T variant="body" style={{ color: colors.textSecondary }}>{dyn.description}</T> : null}
        <T variant="caption">
          Kurucu: {dyn.founder?.username ?? '—'} · Prestij {dyn.prestige} · {JOIN_POLICY_INFO[dyn.joinPolicy].text}
        </T>
      </Card>
      {done ? <Banner tone="success" text={done} testID="apply-done" /> : null}
      {error ? <Banner text={error} testID="apply-error" /> : null}
      {action}

      <SectionHeader title={`Üyeler (${dyn.memberCount})`} />
      <Card>
        {dyn.members.length === 0 ? (
          <EmptyState icon="account-off-outline" title="Üye yok" />
        ) : (
          dyn.members.map((m, i) => (
            <View key={m.profileId}>
              {i > 0 ? <Divider /> : null}
              <MemberRow m={m} />
            </View>
          ))
        )}
      </Card>

      {dyn.charter ? (
        <>
          <SectionHeader title="İç yönetmelik" />
          <Card>
            <T variant="body" style={{ fontSize: 14 }}>
              {dyn.charter}
            </T>
          </Card>
        </>
      ) : null}

      <SectionHeader title="Tarih" action="Tümü" onAction={() => router.push(`/hanedan-tarih?id=${dyn.id}`)} />
      <Card>
        {history.data?.length ? (
          history.data.map((e, i) => (
            <View key={e.id}>
              {i > 0 ? <Divider /> : null}
              <HistoryRow e={e} />
            </View>
          ))
        ) : (
          <T variant="caption">Kuruluş: {formatDate(dyn.foundedAt)}</T>
        )}
      </Card>
    </Screen>
  )
}
