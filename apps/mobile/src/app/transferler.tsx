import { router } from 'expo-router'
import { useState } from 'react'
import { Pressable, View } from 'react-native'
import { SPORT_INFO, TRANSFER_STATUS_INFO, formatAkce, type TransferDto } from '@hanedan/shared'
import { Badge, Banner, Button, Card, EmptyState, ErrorState, Loading, Screen, SectionHeader, T } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { confirm } from '@/lib/confirm'
import { formatRelative } from '@/lib/format'
import { useApi, useRefreshOnFocus } from '@/lib/useApi'
import { colors, space } from '@/theme'

export default function Transfers() {
  const list = useApi<TransferDto[]>('/sports/transfers')
  useRefreshOnFocus(list.reload, !!list.data)
  if (list.loading && !list.data) return <Loading />
  if (list.error && !list.data) return <ErrorState message={list.error} onRetry={list.reload} />
  const open = list.data!.filter((t) => t.status === 'PROPOSED')
  const past = list.data!.filter((t) => t.status !== 'PROPOSED')
  return (
    <Screen edges={['bottom']} testID="transfers-screen" refreshing={list.refreshing} onRefresh={() => void list.reload()}>
      <T variant="caption">Transfer, oyuncu kabul edince (oyuncu başka bir kulüpteyse o kulübün başkanı da onaylayınca) gerçekleşir. İmza ücreti ve bonservis alıcı kulübün bütçesinden ödenir.</T>
      <SectionHeader title="Yanıt bekleyenler" />
      {open.length ? open.map((t) => <TransferCard key={t.id} t={t} onChange={list.reload} />) : <Card><T variant="caption">Bekleyen teklif yok.</T></Card>}
      <SectionHeader title="Geçmiş" />
      {past.length ? past.map((t) => <TransferCard key={t.id} t={t} onChange={list.reload} />) : <EmptyState icon="swap-horizontal" title="Henüz transfer yok" />}
    </Screen>
  )
}

function TransferCard({ t, onChange }: { t: TransferDto; onChange: () => Promise<void> }) {
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  async function act(name: 'accept' | 'decline' | 'cancel') {
    if (name === 'accept' && !(await confirm('Teklifi kabul et', t.viewer.canAcceptAsPlayer ? `${t.club.name} kulübüne ${t.contractDays} günlük sözleşmeyle geçeceksin.` : `${t.player.username}, ${formatAkce(t.transferFee)} bonservisle ${t.club.name} kulübüne geçecek.`, 'Kabul et', false))) return
    setBusy(name)
    setError(null)
    try {
      await api.post(`/sports/transfers/${t.id}/${name}`)
      await onChange()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(null)
    }
  }
  const v = t.viewer
  return (
    <Card testID="transfer-card">
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
        <View style={{ flex: 1 }}>
          <Pressable onPress={() => router.push(`/kulup/${t.club.id}`)}>
            <T variant="heading">
              {t.player.username} → {t.club.name}
            </T>
          </Pressable>
          <T variant="caption">
            {SPORT_INFO[t.club.sport].name}
            {t.fromClub ? ` · ${t.fromClub.name} kulübünden` : ' · serbest oyuncu'} · {formatRelative(t.createdAt)}
          </T>
        </View>
        <Badge text={TRANSFER_STATUS_INFO[t.status]} tone={t.status === 'COMPLETED' ? 'success' : t.status === 'PROPOSED' ? 'gold' : 'muted'} />
      </View>
      <T variant="body">
        İmza ücreti {formatAkce(t.signingFee)}
        {t.fromClub ? ` · bonservis ${formatAkce(t.transferFee)}` : ''} · {t.contractDays} gün
      </T>
      {t.note ? <T variant="caption">“{t.note}”</T> : null}
      {t.status === 'PROPOSED' ? (
        <T variant="caption" style={{ color: colors.textMuted }}>
          Oyuncu onayı: {t.playerAccepted ? 'verildi' : 'bekleniyor'}
          {t.fromClub ? ` · satıcı kulüp onayı: ${t.sellerAccepted ? 'verildi' : 'bekleniyor'}` : ''} · süre {formatRelative(t.expiresAt)} dolar
        </T>
      ) : null}
      {error ? <Banner text={error} testID="transfer-error" /> : null}
      <View style={{ flexDirection: 'row', gap: space.sm }}>
        {v.canAcceptAsPlayer || v.canAcceptAsSeller ? <Button title="Kabul et" style={{ flex: 1 }} onPress={() => void act('accept')} loading={busy === 'accept'} testID="transfer-accept" /> : null}
        {v.canDecline ? <Button title="Reddet" variant="outline" style={{ flex: 1 }} onPress={() => void act('decline')} loading={busy === 'decline'} testID="transfer-decline" /> : null}
        {v.canCancel ? <Button title="Geri çek" variant="ghost" style={{ flex: 1 }} onPress={() => void act('cancel')} loading={busy === 'cancel'} testID="transfer-cancel" /> : null}
      </View>
    </Card>
  )
}
