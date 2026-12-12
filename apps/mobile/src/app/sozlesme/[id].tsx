import { router, useLocalSearchParams } from 'expo-router'
import { useState } from 'react'
import { Pressable, View } from 'react-native'
import { TRADE_CATEGORY_INFO, TRADE_STATUS_INFO, formatAkce, type TradeContractDto, type TradePartyDto } from '@hanedan/shared'
import { Badge, Banner, Button, Card, Divider, ErrorState, Loading, Row, Screen, SectionHeader, T } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { confirm } from '@/lib/confirm'
import { formatRelative } from '@/lib/format'
import { useSession } from '@/lib/session'
import { useApi } from '@/lib/useApi'
import { space } from '@/theme'

function PartyLine({ label, p }: { label: string; p: TradePartyDto }) {
  return (
    <Row
      label={label}
      value={
        <Pressable onPress={() => router.push((p.type === 'COMPANY' ? `/sirket/${p.id}` : `/oyuncu/${p.id}`) as never)} accessibilityRole="link">
          <T variant="body" style={{ textDecorationLine: 'underline' }}>
            {`${p.name}${p.type === 'COMPANY' ? ' (şirket)' : ''}`}
          </T>
        </Pressable>
      }
    />
  )
}

export default function TradeContractDetail() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const q = useApi<TradeContractDto>(`/contracts/${id}`)
  const { reload: reloadSession } = useSession()
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  if (q.loading && !q.data) return <Loading />
  if (q.error && !q.data) return <ErrorState message={q.error} onRetry={q.reload} />
  const c = q.data!
  const total = (BigInt(c.amountPerInstallment) * BigInt(c.installments)).toString()

  async function act(action: 'accept' | 'decline' | 'cancel' | 'release') {
    const texts = {
      accept: ['Sözleşmeyi kabul et', c.myRole === 'PAYER' ? `İlk taksit (${formatAkce(c.amountPerInstallment)} + işlem vergisi) hemen ödenecek, kalanlar her gün otomatik çekilecek.` : `İlk taksit hemen size ödenecek. Ödeyen ödemezse sözleşme ihlal sayılır.`, 'Kabul et'],
      decline: ['Teklifi reddet', 'Teklif kapanır.', 'Reddet'],
      cancel: ['Teklifi geri çek', 'Teklif kapanır.', 'Geri çek'],
      release: ['Sözleşmeyi sonlandır', 'Kalan taksitlerden karşı tarafı muaf tutarsınız. Geri alınamaz.', 'Sonlandır'],
    } as const
    const [t, body, ok] = texts[action]
    if (!(await confirm(t, body, ok, action !== 'accept'))) return
    setBusy(action)
    setErr(null)
    try {
      q.setData(await api.post<TradeContractDto>(`/contracts/${id}/${action}`, {}))
      void reloadSession()
    } catch (e) {
      setErr(errorMessage(e))
    } finally {
      setBusy(null)
    }
  }

  return (
    <Screen edges={['bottom']} testID="trade-contract-screen" refreshing={q.refreshing} onRefresh={q.reload}>
      <Card gold>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: space.sm }}>
          <T variant="title" style={{ flex: 1 }} testID="trade-detail-title">{c.title}</T>
          <Badge text={TRADE_STATUS_INFO[c.status]} tone={c.status === 'ACTIVE' ? 'gold' : c.status === 'COMPLETED' ? 'success' : c.status === 'BREACHED' ? 'crimson' : 'muted'} />
        </View>
        <T variant="caption">{TRADE_CATEGORY_INFO[c.category]} · {formatRelative(c.createdAt)}</T>
        <Divider />
        <PartyLine label="Ödeyen" p={c.payer} />
        <PartyLine label="Alacaklı" p={c.payee} />
        <Row label="Taksit" value={`${c.installments} × ${formatAkce(c.amountPerInstallment)}`} />
        <Row label="Toplam" value={formatAkce(total)} />
        <Row label="Ödenen" value={`${c.installmentsPaid}/${c.installments} · ${formatAkce(c.totalPaid)}`} testID="trade-paid" />
        {c.missedPayments ? <Row label="Kaçırılan ödeme" value={String(c.missedPayments)} /> : null}
        {c.nextDueAt && c.status === 'ACTIVE' ? <Row label="Sonraki ödeme" value={new Date(c.nextDueAt).toLocaleString('tr-TR')} /> : null}
        {c.expiresAt && c.status === 'PROPOSED' ? <Row label="Teklifin son günü" value={new Date(c.expiresAt).toLocaleString('tr-TR')} /> : null}
        {c.myRole ? <T variant="caption" testID="trade-my-role">Bu sözleşmede {c.myRole === 'PAYER' ? 'ödeyen' : 'alacaklı'} taraftasınız.</T> : <T variant="caption">Taraflardan birinin ortağı olarak görüntülüyorsunuz.</T>}
      </Card>

      {c.terms ? (
        <Card>
          <T variant="label">Şartlar</T>
          <T variant="body">{c.terms}</T>
        </Card>
      ) : null}

      {err ? <Banner text={err} testID="trade-action-error" /> : null}
      {c.canAccept ? (
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          <View style={{ flex: 1 }}><Button title="Kabul et" onPress={() => act('accept')} loading={busy === 'accept'} testID="trade-accept" /></View>
          <View style={{ flex: 1 }}><Button title="Reddet" variant="outline" onPress={() => act('decline')} loading={busy === 'decline'} testID="trade-decline" /></View>
        </View>
      ) : null}
      {c.canCancel ? <Button title="Teklifi geri çek" variant="outline" onPress={() => act('cancel')} loading={busy === 'cancel'} testID="trade-cancel" /> : null}
      {c.canRelease ? <Button title="Sözleşmeyi sonlandır (kalan taksitlerden vazgeç)" variant="danger" onPress={() => act('release')} loading={busy === 'release'} testID="trade-release" /> : null}

      <SectionHeader title="Geçmiş" />
      <Card testID="trade-events">
        {c.events.map((e, i) => (
          <View key={e.id}>
            {i > 0 ? <Divider /> : null}
            <T variant="body">{e.text}</T>
            <T variant="caption">{formatRelative(e.createdAt)}</T>
          </View>
        ))}
      </Card>
    </Screen>
  )
}
