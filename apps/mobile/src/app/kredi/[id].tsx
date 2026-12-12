import { useLocalSearchParams } from 'expo-router'
import { useRef, useState } from 'react'
import { View } from 'react-native'
import { LOAN_DEFAULT_AFTER_MISSES, LOAN_STATUS_INFO, formatAkce, formatRate, type LoanDetailDto } from '@hanedan/shared'
import { Badge, Banner, Button, Card, Divider, ErrorState, Field, Loading, Row, Screen, SectionHeader, T } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { confirm, newIdempotencyKey } from '@/lib/confirm'
import { formatDate, formatRelative, formatRemaining, parseAmount } from '@/lib/format'
import { useSession } from '@/lib/session'
import { useApi, useRefreshOnFocus } from '@/lib/useApi'
import { colors, space } from '@/theme'

export default function LoanDetail() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { data: l, error, loading, refreshing, reload, setData } = useApi<LoanDetailDto>(`/loans/${id}`)
  const { reload: reloadSession } = useSession()
  const [amount, setAmount] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const key = useRef(newIdempotencyKey())
  useRefreshOnFocus(reload, !!l)
  if (loading && !l) return <Loading />
  if (error && !l) return <ErrorState message={error} onRetry={reload} />
  if (!l) return null
  const open = l.status === 'ACTIVE' || l.status === 'DEFAULTED'
  const other = l.role === 'BORROWER' ? l.lender : l.borrower

  async function repay(all: boolean) {
    const n = all ? Number(l!.remaining) : parseAmount(amount)
    if (!n) return setErr('Geçerli bir tutar girin')
    if (!(await confirm('Krediyi öde', `${other.username} adlı oyuncuya ${formatAkce(n)} ödenecek.`, 'Öde', false))) return
    setBusy(all ? 'all' : 'part')
    setErr(null)
    try {
      setData(await api.post<LoanDetailDto>(`/loans/${l!.id}/repay`, { amount: n, idempotencyKey: key.current }))
      key.current = newIdempotencyKey()
      setAmount('')
      void reloadSession()
    } catch (e) {
      setErr(errorMessage(e))
    } finally {
      setBusy(null)
    }
  }

  async function forgive() {
    const ok = await confirm('Borcu sil', `${other.username} adlı oyuncunun kalan ${formatAkce(l!.remaining)} borcu silinecek ve artık tahsil edilmeyecek. Geri alınamaz.`, 'Borcu sil')
    if (!ok) return
    setBusy('forgive')
    setErr(null)
    try {
      setData(await api.post<LoanDetailDto>(`/loans/${l!.id}/forgive`, {}))
    } catch (e) {
      setErr(errorMessage(e))
    } finally {
      setBusy(null)
    }
  }

  return (
    <Screen edges={['bottom']} testID="loan-screen" refreshing={refreshing} onRefresh={reload}>
      <Card gold>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <T variant="label">{l.role === 'BORROWER' ? `Alacaklı: ${other.username}` : `Borçlu: ${other.username}`}</T>
          <Badge text={LOAN_STATUS_INFO[l.status]} tone={l.status === 'DEFAULTED' ? 'crimson' : l.status === 'ACTIVE' ? 'gold' : 'success'} />
        </View>
        <T variant="display" style={{ fontSize: 28, color: colors.goldBright }} testID="loan-remaining">
          {formatAkce(l.remaining)}
        </T>
        <T variant="caption">kalan borç · toplam {formatAkce(l.totalDue)}</T>
        <Divider />
        <Row label="Anapara" value={formatAkce(l.principal)} />
        <Row label="Toplam faiz" value={`${formatRate(l.rateBps)} (${formatAkce(BigInt(l.totalDue) - BigInt(l.principal))})`} />
        <Row label="Vade" value={`${l.termDays} gün · ${l.installmentsDue}/${l.termDays} taksit vadesi geldi`} />
        <Row label="Günlük taksit" value={formatAkce(l.installment)} />
        <Row label="Ödenen" value={formatAkce(l.repaid)} testID="loan-repaid" />
        {l.overdue !== '0' ? <Row label="Gecikmedeki tutar" value={<T variant="body" style={{ color: colors.danger }}>{formatAkce(l.overdue)}</T>} /> : null}
        {open && l.nextDueAt ? <Row label="Sonraki tahsilat" value={formatRemaining(new Date(l.nextDueAt).getTime() - Date.now())} /> : null}
        <Row label="Başlangıç" value={formatDate(l.startedAt)} />
      </Card>
      {l.missedPayments > 0 && l.status === 'ACTIVE' ? <Banner text={`Art arda ${l.missedPayments} taksit tam ödenemedi. ${LOAN_DEFAULT_AFTER_MISSES} olursa kredi temerrüde düşer.`} /> : null}
      {err ? <Banner text={err} testID="loan-error" /> : null}

      {open && l.role === 'BORROWER' ? (
        <Card testID="repay-card">
          <T variant="heading">Erken / ek ödeme</T>
          <T variant="caption">Ödeme ana hesabından yapılır; faiz indirimi yoktur.</T>
          <Field label="Tutar (ak)" value={amount} onChangeText={(v) => setAmount(v.replace(/[^\d.]/g, ''))} keyboardType="number-pad" testID="repay-amount" />
          <View style={{ flexDirection: 'row', gap: space.sm }}>
            <Button title="Öde" variant="outline" onPress={() => repay(false)} loading={busy === 'part'} style={{ flex: 1 }} testID="repay-submit" />
            <Button title="Tamamını öde" onPress={() => repay(true)} loading={busy === 'all'} style={{ flex: 1 }} testID="repay-all" />
          </View>
        </Card>
      ) : null}
      {open && l.role === 'LENDER' ? <Button title="Kalan borcu sil" variant="danger" onPress={forgive} loading={busy === 'forgive'} testID="forgive" /> : null}

      <SectionHeader title="Kredi hareketleri" />
      <Card testID="loan-events">
        {l.events.map((e, i) => (
          <View key={e.id}>
            {i > 0 ? <Divider /> : null}
            <T variant="body" style={{ fontSize: 14 }}>{e.text}</T>
            <T variant="caption">{formatRelative(e.createdAt)}</T>
          </View>
        ))}
      </Card>
    </Screen>
  )
}
