import { useLocalSearchParams } from 'expo-router'
import { useState } from 'react'
import { View } from 'react-native'
import { PROPOSAL_KIND_INFO, PROPOSAL_KINDS, PROPOSAL_TTL_DAYS, formatAkce, proposalSchema, type CompanyDto, type ProposalDto, type ProposalKind } from '@hanedan/shared'
import { ProposalCard } from '@/components/Companies'
import { Choice } from '@/components/Dynasty'
import { Banner, Button, Card, EmptyState, ErrorState, Field, Loading, Screen, SectionHeader, T } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { confirm } from '@/lib/confirm'
import { parseAmount } from '@/lib/format'
import { useSession } from '@/lib/session'
import { useApi } from '@/lib/useApi'
import { space } from '@/theme'

export default function Proposals() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const company = useApi<CompanyDto>(`/companies/${id}`)
  const list = useApi<ProposalDto[]>(`/companies/${id}/proposals`)
  const { reload: reloadSession } = useSession()
  if ((list.loading && !list.data) || (company.loading && !company.data)) return <Loading />
  if (list.error && !list.data) return <ErrorState message={list.error} onRetry={list.reload} />
  const c = company.data
  const changed = (rows: ProposalDto[]) => {
    if (rows.length) list.setData(rows)
    void list.reload()
    void company.reload()
    void reloadSession()
  }
  const open = (list.data ?? []).filter((p) => p.status === 'OPEN')
  const past = (list.data ?? []).filter((p) => p.status !== 'OPEN')

  return (
    <Screen edges={['bottom']} testID="proposals-screen" refreshing={list.refreshing} onRefresh={list.reload}>
      <T variant="caption">
        Her ortağın oyu hisse sayısı kadardır. Evet oyları hisselerin yarısını aşınca karar hemen uygulanır; hayır oyları yarıya ulaşırsa öneri reddedilir. Oylama {PROPOSAL_TTL_DAYS} gün sürer. Hisselerin çoğunluğuna sahip ortak tek başına karar alabilir.
      </T>
      {c?.viewer.isShareholder && c.status === 'ACTIVE' ? <NewProposal companyId={id} treasury={c.treasury?.balance ?? '0'} onDone={changed} /> : null}
      <SectionHeader title="Oylamadakiler" />
      <View style={{ gap: space.sm }} testID="open-proposals">
        {open.length ? open.map((p) => <ProposalCard key={p.id} p={p} onChange={changed} />) : <Card><T variant="caption">Oylamada karar yok.</T></Card>}
      </View>
      <SectionHeader title="Geçmiş kararlar" />
      <View style={{ gap: space.sm }}>
        {past.length ? past.map((p) => <ProposalCard key={p.id} p={p} onChange={changed} />) : <Card><EmptyState icon="gavel" title="Henüz karar yok" /></Card>}
      </View>
    </Screen>
  )
}

function NewProposal({ companyId, treasury, onDone }: { companyId: string; treasury: string; onDone: (rows: ProposalDto[]) => void }) {
  const [show, setShow] = useState(false)
  const [kind, setKind] = useState<ProposalKind>('DIVIDEND')
  const [ceo, setCeo] = useState('')
  const [amount, setAmount] = useState('')
  const [note, setNote] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  if (!show) return <Button title="Karar öner" icon="plus" variant="outline" onPress={() => setShow(true)} testID="new-proposal" />

  async function submit() {
    const r = proposalSchema.safeParse({ kind, note, ...(kind === 'APPOINT_CEO' ? { ceoUsername: ceo } : {}), ...(kind === 'DIVIDEND' ? { amount: parseAmount(amount) ?? -1 } : {}) })
    if (!r.success) return setErrors(Object.fromEntries(r.error.issues.map((i) => [String(i.path[0]), i.message])))
    setErrors({})
    if (kind === 'DISSOLVE' && !(await confirm('Tasfiye öner', 'Kabul edilirse tüm iş ve ticari sözleşmeler sona erer, kasa ortaklara dağıtılır ve şirket kapanır. Geri alınamaz.', 'Öner'))) return
    setBusy(true)
    setErr(null)
    try {
      onDone(await api.post<ProposalDto[]>(`/companies/${companyId}/proposals`, r.data))
      setShow(false)
      setNote('')
    } catch (e) {
      setErr(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card testID="proposal-form">
      <View style={{ gap: space.md }}>
        <Choice options={PROPOSAL_KINDS.map((k) => ({ value: k, label: PROPOSAL_KIND_INFO[k].name }))} value={kind} onChange={setKind} testIDPrefix="proposal-kind" />
        <T variant="caption">{PROPOSAL_KIND_INFO[kind].text}</T>
        {kind === 'APPOINT_CEO' ? <Field label="Genel müdür adayı (oyuncu adı)" value={ceo} onChangeText={setCeo} autoCapitalize="none" error={errors.ceoUsername} testID="proposal-ceo" /> : null}
        {kind === 'DIVIDEND' ? <Field label={`Dağıtılacak tutar (kasada ${formatAkce(treasury)})`} value={amount} onChangeText={(v) => setAmount(v.replace(/[^\d.]/g, ''))} keyboardType="number-pad" error={errors.amount} testID="proposal-amount" /> : null}
        <Field label="Gerekçe (isteğe bağlı)" value={note} onChangeText={setNote} maxLength={280} error={errors.note} testID="proposal-note" />
        {err ? <Banner text={err} testID="proposal-error" /> : null}
        <Button title="Oylamaya sun" onPress={submit} loading={busy} testID="proposal-submit" />
      </View>
    </Card>
  )
}
