import { router, useLocalSearchParams } from 'expo-router'
import { useState } from 'react'
import { View } from 'react-native'
import {
  TRADE_CATEGORIES,
  TRADE_CATEGORY_INFO,
  TRADE_CONTRACT_OFFER_TTL_DAYS,
  formatAkce,
  formatRate,
  taxOf,
  type BankOverviewDto,
  tradeContractSchema,
  type MyCompaniesDto,
  type PartyType,
  type TradeCategory,
  type TradeContractDto,
} from '@hanedan/shared'
import { Choice } from '@/components/Dynasty'
import { Banner, Button, Card, Field, Loading, Row, Screen, T } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { confirm } from '@/lib/confirm'
import { parseAmount } from '@/lib/format'
import { useApi } from '@/lib/useApi'
import { space } from '@/theme'

export default function NewTradeContract() {
  const params = useLocalSearchParams<{ counterparty?: string; counterpartyType?: string; asCompanyId?: string }>()
  const mine = useApi<MyCompaniesDto>('/companies/mine')
  const bank = useApi<BankOverviewDto>('/bank/overview')
  const [as, setAs] = useState<string>(params.asCompanyId ?? 'self')
  const [cpType, setCpType] = useState<PartyType>(params.counterpartyType === 'COMPANY' ? 'COMPANY' : 'PLAYER')
  const [cp, setCp] = useState(params.counterparty ?? '')
  const [role, setRole] = useState<'PAYER' | 'PAYEE'>('PAYEE')
  const [category, setCategory] = useState<TradeCategory>('SERVICE')
  const [title, setTitle] = useState('')
  const [terms, setTerms] = useState('')
  const [amount, setAmount] = useState('')
  const [installments, setInstallments] = useState('1')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  if (mine.loading && !mine.data) return <Loading />

  const asOptions = [{ value: 'self', label: 'Kendi adıma' }, ...(mine.data?.managed ?? []).map((c) => ({ value: c.id, label: c.name }))]
  const amt = parseAmount(amount) ?? 0
  const n = Number(installments) || 0
  const total = amt * n
  const taxBps = bank.data?.tax.transferTaxBps ?? 0
  const tax = amt > 0 && Number.isInteger(amt) && n > 0 ? taxOf(amt, taxBps) * BigInt(n) : 0n

  async function submit() {
    const r = tradeContractSchema.safeParse({
      ...(as !== 'self' ? { asCompanyId: as } : {}),
      counterpartyType: cpType,
      counterparty: cp,
      proposerRole: role,
      category,
      title,
      terms,
      amountPerInstallment: amt,
      installments: n,
    })
    if (!r.success) return setErrors(Object.fromEntries(r.error.issues.map((i) => [String(i.path[0]), i.message])))
    setErrors({})
    if (!(await confirm('Sözleşme teklifi', `${cp} için ${n} × ${formatAkce(String(amt))} = ${formatAkce(String(total))} tutarında teklif gönderilecek. ${role === 'PAYER' ? 'Kabul edilirse ilk taksit hemen hesabınızdan çekilir.' : 'Kabul edilirse ilk taksit hemen size ödenir.'}`, 'Gönder', false))) return
    setBusy(true)
    setErr(null)
    try {
      const c = await api.post<TradeContractDto>('/contracts', r.data)
      router.replace(`/sozlesme/${c.id}`)
    } catch (e) {
      setErr(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Screen edges={['bottom']} testID="new-trade-screen">
      <Card>
        <View style={{ gap: space.md }}>
          <T variant="label">Teklifi veren</T>
          <Choice options={asOptions} value={as} onChange={setAs} testIDPrefix="trade-as" />
          <T variant="label">Karşı taraf</T>
          <Choice options={[{ value: 'PLAYER' as const, label: 'Oyuncu' }, { value: 'COMPANY' as const, label: 'Şirket' }]} value={cpType} onChange={setCpType} testIDPrefix="trade-cptype" />
          <Field label={cpType === 'PLAYER' ? 'Oyuncu adı' : 'Şirket adı'} value={cp} onChangeText={setCp} autoCapitalize={cpType === 'PLAYER' ? 'none' : 'words'} error={errors.counterparty} testID="trade-counterparty" />
          <T variant="label">Para akışı</T>
          <Choice options={[{ value: 'PAYEE' as const, label: 'Hizmet/ürün veriyorum, ödeme alacağım' }, { value: 'PAYER' as const, label: 'Hizmet/ürün alıyorum, ödeyeceğim' }]} value={role} onChange={setRole} testIDPrefix="trade-role" />
          <T variant="label">Tür</T>
          <Choice options={TRADE_CATEGORIES.map((c) => ({ value: c, label: TRADE_CATEGORY_INFO[c] }))} value={category} onChange={setCategory} testIDPrefix="trade-category" />
          <Field label="Başlık" value={title} onChangeText={setTitle} maxLength={60} error={errors.title} testID="trade-title" />
          <Field label="Şartlar (isteğe bağlı)" value={terms} onChangeText={setTerms} maxLength={1000} multiline error={errors.terms} testID="trade-terms" />
          <Field label="Taksit tutarı (ak)" value={amount} onChangeText={(v) => setAmount(v.replace(/[^\d.]/g, ''))} keyboardType="number-pad" error={errors.amountPerInstallment} testID="trade-amount" />
          <Field label="Taksit sayısı (günlük)" value={installments} onChangeText={(v) => setInstallments(v.replace(/\D/g, ''))} keyboardType="number-pad" error={errors.installments} testID="trade-installments" />
        </View>
      </Card>
      <Card gold testID="trade-summary">
        <Row label="Toplam" value={formatAkce(String(total))} testID="trade-total" />
        <Row label={`Taksit başı işlem vergisi toplamı (${formatRate(taxBps)}, ödeyen öder)`} value={formatAkce(tax)} />
        <T variant="caption">Teklif {TRADE_CONTRACT_OFFER_TTL_DAYS} gün içinde yanıtlanmazsa düşer. Şirket alacaklı ise eş zamanlı yürüyebilecek sözleşme sayısı çalışan sayısına bağlıdır.</T>
      </Card>
      {err ? <Banner text={err} testID="trade-error" /> : null}
      <Button title="Teklifi gönder" onPress={submit} loading={busy} testID="trade-submit" />
    </Screen>
  )
}
