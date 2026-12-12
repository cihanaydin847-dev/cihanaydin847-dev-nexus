import { router } from 'expo-router'
import { useState } from 'react'
import { View } from 'react-native'
import { LOAN_DEFAULT_AFTER_MISSES, LOAN_MAX, LOAN_MAX_RATE_BPS, LOAN_MAX_TERM_DAYS, MAX_ACTIVE_LOANS_AS_BORROWER, formatRate, loanRequestSchema, type MyLoansDto } from '@hanedan/shared'
import { NavRow } from '@/components/Dynasty'
import { LoanRow, OfferCard, RequestRow } from '@/components/Loans'
import { Banner, Button, Card, Divider, ErrorState, Field, Loading, Screen, SectionHeader, T } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { parseAmount, parsePercent } from '@/lib/format'
import { useSession } from '@/lib/session'
import { useApi, useRefreshOnFocus } from '@/lib/useApi'
import { space } from '@/theme'

export default function LoansHub() {
  const { data, error, loading, refreshing, reload } = useApi<MyLoansDto>('/loans/mine')
  const { reload: reloadSession } = useSession()
  const [cancelErr, setCancelErr] = useState<string | null>(null)
  useRefreshOnFocus(reload, !!data)
  if (loading && !data) return <Loading />
  if (error && !data) return <ErrorState message={error} onRetry={reload} />
  if (!data) return null
  const refresh = () => {
    void reload()
    void reloadSession()
  }
  const open = (l: MyLoansDto['borrowed'][number]) => l.status === 'ACTIVE' || l.status === 'DEFAULTED'

  async function cancel(id: string) {
    setCancelErr(null)
    try {
      await api.del(`/loans/requests/${id}`)
      refresh()
    } catch (e) {
      setCancelErr(errorMessage(e))
    }
  }

  return (
    <Screen edges={['bottom']} testID="loans-screen" refreshing={refreshing} onRefresh={refresh}>
      <T variant="caption">
        Krediyi yalnızca oyuncular kendi paralarıyla verir; oyun para yaratmaz. Taksitler her 24 saatte borçlunun hesabından (önce ana, sonra birikim) otomatik tahsil edilir. Art arda {LOAN_DEFAULT_AFTER_MISSES} taksit ödenmezse kredi temerrüde düşer, itibar kaybedilir ve dünya gündemine yazılır.
      </T>
      <Card>
        <NavRow icon="clipboard-text-search-outline" title="Kredi talepleri" text="Kredi arayan oyuncular; teklif ver, faiz kazan" onPress={() => router.push('/kredi-talepleri')} testID="nav-loan-requests" />
        <Divider />
        <NavRow icon="cash-plus" title="Kredi teklif et" text="Belirli bir oyuncuya doğrudan kredi teklif et" onPress={() => router.push('/kredi-teklif')} testID="nav-loan-offer" />
      </Card>

      {data.incomingOffers.length ? (
        <>
          <SectionHeader title={`Sana gelen teklifler (${data.incomingOffers.length})`} />
          <Card>
            {data.incomingOffers.map((o) => (
              <OfferCard key={o.id} o={o} mode="incoming" onDone={refresh} />
            ))}
          </Card>
        </>
      ) : null}

      <SectionHeader title="Kredi talebim" />
      {data.myRequest ? (
        <Card testID="my-request">
          <RequestRow r={data.myRequest} />
          {cancelErr ? <Banner text={cancelErr} /> : null}
          <Button title="Talebi iptal et" variant="ghost" onPress={() => cancel(data.myRequest!.id)} testID="cancel-request" />
        </Card>
      ) : (
        <RequestForm onDone={refresh} />
      )}

      <SectionHeader title="Aldığım krediler" />
      <Card testID="borrowed">
        {data.borrowed.length ? data.borrowed.map((l, i) => <View key={l.id}>{i > 0 ? <Divider /> : null}<LoanRow l={l} /></View>) : <T variant="caption">Henüz kredi almadın. Aynı anda en fazla {MAX_ACTIVE_LOANS_AS_BORROWER} açık kredin olabilir.</T>}
      </Card>

      <SectionHeader title="Verdiğim krediler" />
      <Card testID="lent">
        {data.lent.length ? data.lent.map((l, i) => <View key={l.id}>{i > 0 ? <Divider /> : null}<LoanRow l={l} /></View>) : <T variant="caption">Henüz kimseye kredi vermedin.</T>}
      </Card>

      {data.outgoingOffers.length ? (
        <>
          <SectionHeader title="Yanıt bekleyen tekliflerim" />
          <Card>
            {data.outgoingOffers.map((o) => (
              <OfferCard key={o.id} o={o} mode="outgoing" onDone={refresh} />
            ))}
          </Card>
        </>
      ) : null}
      {data.borrowed.some(open) ? <T variant="caption">Taksit tarihleri ve erken ödeme için krediye dokun.</T> : null}
    </Screen>
  )
}

function RequestForm({ onDone }: { onDone: () => void }) {
  const [show, setShow] = useState(false)
  const [amount, setAmount] = useState('')
  const [rate, setRate] = useState('')
  const [term, setTerm] = useState('')
  const [purpose, setPurpose] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  if (!show) return <Button title="Kredi talebi oluştur" variant="outline" icon="plus" onPress={() => setShow(true)} testID="new-request" />

  async function submit() {
    const r = loanRequestSchema.safeParse({ amount: parseAmount(amount) ?? -1, maxRateBps: parsePercent(rate) ?? -1, termDays: Number(term || -1), purpose })
    if (!r.success) return setErrors(Object.fromEntries(r.error.issues.map((i) => [String(i.path[0]), i.message])))
    setErrors({})
    setBusy(true)
    setError(null)
    try {
      await api.post('/loans/requests', r.data)
      onDone()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card testID="request-form">
      <View style={{ gap: space.md }}>
        <Field label={`Tutar (ak, en fazla ${LOAN_MAX.toLocaleString('tr-TR')})`} value={amount} onChangeText={(v) => setAmount(v.replace(/[^\d.]/g, ''))} keyboardType="number-pad" error={errors.amount} testID="request-amount" />
        <Field label={`Kabul ettiğin en yüksek toplam faiz (%, en fazla ${formatRate(LOAN_MAX_RATE_BPS)})`} value={rate} onChangeText={setRate} keyboardType="decimal-pad" placeholder="ör. 10" error={errors.maxRateBps} testID="request-rate" />
        <Field label={`Vade (gün, en fazla ${LOAN_MAX_TERM_DAYS})`} value={term} onChangeText={(v) => setTerm(v.replace(/\D/g, ''))} keyboardType="number-pad" error={errors.termDays} testID="request-term" />
        <Field label="Amaç" value={purpose} onChangeText={setPurpose} maxLength={280} placeholder="ör. Hanedan kasasına sermaye" error={errors.purpose} testID="request-purpose" />
        {error ? <Banner text={error} /> : null}
        <Button title="Talebi yayınla" onPress={submit} loading={busy} testID="request-submit" />
      </View>
    </Card>
  )
}
