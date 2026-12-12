import { router } from 'expo-router'
import { useState } from 'react'
import { KeyboardAvoidingView, Platform, View } from 'react-native'
import {
  BUDGET_HOLDERS,
  CENSURABLE_OFFICES,
  LAW_KINDS,
  LAW_KIND_INFO,
  LAW_VOTING_HOURS,
  OFFICE_INFO,
  TAX_LIMITS,
  formatAkce,
  formatRate,
  lawSchema,
  type BudgetHolder,
  type GovernmentDto,
  type LawDto,
  type LawKind,
  type ParliamentDto,
} from '@hanedan/shared'
import { Choice } from '@/components/Dynasty'
import { Banner, Button, Card, ErrorState, Field, Loading, Row, Screen, T } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { confirm } from '@/lib/confirm'
import { parseAmount, parsePercent } from '@/lib/format'
import { useApi } from '@/lib/useApi'
import { space } from '@/theme'

export default function ProposeLaw() {
  const parl = useApi<ParliamentDto>('/politics/parliament')
  const gov = useApi<GovernmentDto>('/politics/government')
  const [kind, setKind] = useState<LawKind>('GENERAL')
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [transfer, setTransfer] = useState('')
  const [income, setIncome] = useState('')
  const [alloc, setAlloc] = useState<Record<string, string>>({})
  const [playerId, setPlayerId] = useState('')
  const [office, setOffice] = useState<string>('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  if ((parl.loading && !parl.data) || (gov.loading && !gov.data)) return <Loading />
  if (parl.error || gov.error) return <ErrorState message={(parl.error ?? gov.error)!} onRetry={() => void Promise.all([parl.reload(), gov.reload()])} />
  const p = parl.data!
  const g = gov.data!
  if (!p.viewer.isMp) return <ErrorState message="Kanun teklifini yalnızca milletvekilleri verebilir." onRetry={parl.reload} />

  const kinds = LAW_KINDS.filter((k) => k !== 'BUDGET' || p.viewer.isPrimeMinister)
  const mps = p.seats.filter((s) => s.holder).map((s) => ({ value: s.holder!.id, label: s.holder!.username }))
  const heldCensurable = CENSURABLE_OFFICES.filter((o) => g.offices.some((x) => x.office === o && x.holder))

  async function submit() {
    setError(null)
    let input: Record<string, unknown> = { kind, title, body }
    if (kind === 'TAX') {
      const t = parsePercent(transfer)
      const i = parsePercent(income)
      if (t === null || i === null) return setError('Vergi oranlarını yüzde olarak girin (ör. 2 ya da 7,5).')
      input = { ...input, transferTaxBps: t, incomeTaxBps: i }
    }
    if (kind === 'BUDGET') {
      const allocations: Record<string, number> = {}
      for (const h of BUDGET_HOLDERS) {
        if (!alloc[h]) continue
        const n = parseAmount(alloc[h]!)
        if (n === null) return setError(`${OFFICE_INFO[h].name} için geçerli bir tutar girin.`)
        allocations[h] = n
      }
      input = { ...input, allocations }
    }
    if (kind === 'CONFIDENCE' || kind === 'SPEAKER') input = { ...input, playerId }
    if (kind === 'CENSURE') input = { ...input, office }
    const parsed = lawSchema.safeParse(input)
    if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? 'Bilgileri kontrol edin.')
    if (!(await confirm('Teklifi sun', `${LAW_KIND_INFO[kind].name} meclis oylamasına açılacak (${LAW_VOTING_HOURS} saat).`, 'Sun', false))) return
    setBusy(true)
    try {
      const law = await api.post<LawDto>('/politics/laws', parsed.data)
      router.replace(`/kanun/${law.id}`)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen edges={['bottom']} testID="propose-law-screen">
        <Card>
          <T variant="label">Teklif türü</T>
          <Choice options={kinds.map((k) => ({ value: k, label: LAW_KIND_INFO[k].name }))} value={kind} onChange={setKind} testIDPrefix="law-kind" />
          <T variant="caption">{LAW_KIND_INFO[kind].text}</T>
          {!p.viewer.isPrimeMinister ? <T variant="caption">Bütçe teklifini yalnızca Hükümet Başkanı sunabilir.</T> : null}
        </Card>
        <Card>
          <Field label="Başlık" value={title} onChangeText={setTitle} maxLength={120} testID="law-title" />
          <Field label={kind === 'GENERAL' ? 'Kanun metni' : 'Gerekçe'} value={body} onChangeText={setBody} maxLength={3000} multiline testID="law-body" />

          {kind === 'TAX' ? (
            <View style={{ gap: space.sm }}>
              <Row label="Yürürlükteki transfer vergisi" value={formatRate(g.tax.transferTaxBps)} />
              <Row label="Yürürlükteki gelir vergisi" value={formatRate(g.tax.incomeTaxBps)} />
              <Field label={`Yeni transfer vergisi (%, en fazla ${TAX_LIMITS.transferTaxBps.max / 100})`} value={transfer} onChangeText={setTransfer} keyboardType="decimal-pad" testID="law-transfer" />
              <Field label={`Yeni gelir vergisi (%, en fazla ${TAX_LIMITS.incomeTaxBps.max / 100})`} value={income} onChangeText={setIncome} keyboardType="decimal-pad" testID="law-income" />
            </View>
          ) : null}

          {kind === 'BUDGET' ? (
            <View style={{ gap: space.sm }}>
              <Row label="Hazine" value={formatAkce(g.treasury)} />
              <T variant="caption">Kabul edilirse tutarlar hazineden ilgili bütçe hesaplarına çift taraflı kayıtla aktarılır. Toplam hazine bakiyesini aşamaz.</T>
              {BUDGET_HOLDERS.map((h: BudgetHolder) => (
                <Field key={h} label={`${OFFICE_INFO[h].name} (ak)`} value={alloc[h] ?? ''} onChangeText={(t) => setAlloc((a) => ({ ...a, [h]: t.replace(/[^\d.]/g, '') }))} keyboardType="number-pad" testID={`law-alloc-${h}`} />
              ))}
            </View>
          ) : null}

          {kind === 'CONFIDENCE' || kind === 'SPEAKER' ? (
            <View style={{ gap: space.sm }}>
              <T variant="label">{kind === 'CONFIDENCE' ? 'Hükümet Başkanı adayı' : 'Meclis Başkanı adayı'} (milletvekili)</T>
              {mps.length ? <Choice options={mps} value={playerId} onChange={setPlayerId} testIDPrefix="law-player" /> : <T variant="caption">Mecliste milletvekili yok.</T>}
            </View>
          ) : null}

          {kind === 'CENSURE' ? (
            <View style={{ gap: space.sm }}>
              <T variant="label">Düşürülecek makam</T>
              {heldCensurable.length ? (
                <Choice options={heldCensurable.map((o) => ({ value: o, label: OFFICE_INFO[o].name }))} value={office} onChange={setOffice} testIDPrefix="law-office" />
              ) : (
                <T variant="caption">Gensoru verilebilecek dolu bir makam yok.</T>
              )}
            </View>
          ) : null}

          {error ? <Banner text={error} testID="law-error" /> : null}
          <Button title="Teklifi sun" onPress={submit} loading={busy} testID="law-submit" />
        </Card>
      </Screen>
    </KeyboardAvoidingView>
  )
}
