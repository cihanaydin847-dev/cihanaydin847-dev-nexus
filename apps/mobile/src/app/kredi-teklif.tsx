import { router, useLocalSearchParams } from 'expo-router'
import { useState } from 'react'
import { KeyboardAvoidingView, Platform, View } from 'react-native'
import { LOAN_MAX_RATE_BPS, LOAN_MAX_TERM_DAYS, LOAN_OFFER_TTL_DAYS, formatAkce, formatRate, loanOfferSchema, loanTerms, type LoanRequestDto } from '@hanedan/shared'
import { RequestRow } from '@/components/Loans'
import { Banner, Button, Card, Divider, Field, Row, Screen, T } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { confirm } from '@/lib/confirm'
import { parseAmount, parsePercent } from '@/lib/format'
import { useApi } from '@/lib/useApi'
import { space } from '@/theme'

export default function MakeLoanOffer() {
  const { requestId } = useLocalSearchParams<{ requestId?: string }>()
  const requests = useApi<LoanRequestDto[]>(requestId ? '/loans/requests?limit=50' : null)
  const request = requests.data?.find((r) => r.id === requestId) ?? null
  const [borrower, setBorrower] = useState('')
  const [principal, setPrincipal] = useState(request ? String(request.amount) : '')
  const [rate, setRate] = useState('')
  const [term, setTerm] = useState('')
  const [note, setNote] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const p = parseAmount(principal || (request?.amount ?? ''))
  const bps = parsePercent(rate || (request ? String(request.maxRateBps / 100) : ''))
  const days = Number(term || request?.termDays || 0)
  const terms = p && bps !== null && days > 0 ? loanTerms(p, bps, days) : null

  async function submit() {
    const input = { ...(requestId ? { requestId } : { borrower: borrower.trim() }), principal: p ?? -1, rateBps: bps ?? -1, termDays: days || -1, note: note.trim() }
    const r = loanOfferSchema.safeParse(input)
    if (!r.success) return setErrors(Object.fromEntries(r.error.issues.map((i) => [String(i.path[0]), i.message])))
    setErrors({})
    const ok = await confirm('Kredi teklifi', `Kabul edilirse ${formatAkce(r.data.principal)} hesabından borçluya aktarılacak. Geri ödeme otomatik tahsil edilir; borçlu ödeyemezse paranı kaybedebilirsin.`, 'Teklif et', false)
    if (!ok) return
    setBusy(true)
    setError(null)
    try {
      await api.post('/loans/offers', r.data)
      router.dismissTo('/krediler')
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen edges={['bottom']} testID="loan-offer-screen">
        {request ? <RequestRow r={request} /> : null}
        <Card>
          <View style={{ gap: space.md }}>
            {!requestId ? <Field label="Borçlu (oyuncu adı)" value={borrower} onChangeText={setBorrower} autoCapitalize="none" maxLength={32} error={errors.borrower} testID="offer-borrower" /> : null}
            <Field label="Anapara (ak)" value={principal} onChangeText={(v) => setPrincipal(v.replace(/[^\d.]/g, ''))} keyboardType="number-pad" placeholder={request ? String(request.amount) : 'ör. 2000'} error={errors.principal} testID="offer-principal" />
            <Field label={`Toplam faiz (%, en fazla ${formatRate(LOAN_MAX_RATE_BPS)})`} value={rate} onChangeText={setRate} keyboardType="decimal-pad" placeholder={request ? String(request.maxRateBps / 100) : 'ör. 10'} error={errors.rateBps} testID="offer-rate" />
            <Field label={`Vade (gün, en fazla ${LOAN_MAX_TERM_DAYS})`} value={term} onChangeText={(v) => setTerm(v.replace(/\D/g, ''))} keyboardType="number-pad" placeholder={request ? String(request.termDays) : 'ör. 7'} error={errors.termDays} testID="offer-term" />
            <Field label="Not (isteğe bağlı)" value={note} onChangeText={setNote} maxLength={280} testID="offer-note-input" />
          </View>
        </Card>
        {terms ? (
          <Card testID="offer-terms">
            <Row label="Faiz geliri" value={formatAkce(terms.interest)} />
            <Row label="Toplam geri ödeme" value={formatAkce(terms.totalDue)} testID="offer-total" />
            <Divider />
            <Row label="Günlük taksit" value={formatAkce(terms.installment)} testID="offer-installment" />
          </Card>
        ) : null}
        {error ? <Banner text={error} testID="offer-error" /> : null}
        <Button title="Teklif gönder" onPress={submit} loading={busy} testID="offer-submit" />
        <T variant="caption">Teklif {LOAN_OFFER_TTL_DAYS} gün geçerlidir. Anaparanın teklif anında ve kabul anında ana hesabında bulunması gerekir.</T>
      </Screen>
    </KeyboardAvoidingView>
  )
}
