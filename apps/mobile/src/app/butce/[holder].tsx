import { useLocalSearchParams } from 'expo-router'
import { useRef, useState } from 'react'
import { View } from 'react-native'
import {
  BUDGET_HOLDERS,
  GRANT_MAX,
  OFFICE_INFO,
  TENDER_MAX_HOURS,
  TENDER_MIN_HOURS,
  TENDER_STATUS_INFO,
  formatAkce,
  type BudgetHolder,
  type GovernmentDto,
  type TenderDto,
} from '@hanedan/shared'
import { PlayerLink } from '@/components/Politics'
import { Choice } from '@/components/Dynasty'
import { Badge, Banner, Button, Card, Divider, ErrorState, Field, Loading, Row, Screen, SectionHeader, T } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { confirm, newIdempotencyKey } from '@/lib/confirm'
import { formatDateTime, formatRelative, parseAmount } from '@/lib/format'
import { useApi, useRefreshOnFocus } from '@/lib/useApi'
import { space } from '@/theme'

type TargetType = 'PLAYER' | 'COMPANY' | 'OUTLET' | 'CLUB'
const TARGET_LABEL: Record<TargetType, string> = { PLAYER: 'Oyuncu', COMPANY: 'Şirket', OUTLET: 'Yayın kuruluşu', CLUB: 'Kulüp' }
const TARGET_LIST: Record<Exclude<TargetType, 'PLAYER'>, string> = { COMPANY: '/companies?limit=50', OUTLET: '/media/outlets?limit=50', CLUB: '/sports/clubs?limit=50' }

export default function BudgetScreen() {
  const { holder: raw } = useLocalSearchParams<{ holder: string }>()
  const holder = (BUDGET_HOLDERS as readonly string[]).includes(raw ?? '') ? (raw as BudgetHolder) : null
  const gov = useApi<GovernmentDto>('/politics/government')
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [targetType, setTargetType] = useState<TargetType | null>(null)
  const [target, setTarget] = useState('')
  const [amount, setAmount] = useState('')
  const [purpose, setPurpose] = useState('')
  const [tTitle, setTTitle] = useState('')
  const [tDesc, setTDesc] = useState('')
  const [tMax, setTMax] = useState('')
  const [tHours, setTHours] = useState('24')
  const [bidCompany, setBidCompany] = useState<Record<string, string>>({})
  const [bidPrice, setBidPrice] = useState<Record<string, string>>({})
  const grantKey = useRef(newIdempotencyKey())
  const budget = gov.data?.budgets.find((b) => b.holder === holder)
  const type = targetType ?? budget?.targets[0] ?? null
  const list = useApi<Array<{ id: string; name: string }>>(type && type !== 'PLAYER' ? TARGET_LIST[type] : null)
  useRefreshOnFocus(gov.reload, !!gov.data)

  if (!holder) return <ErrorState message="Böyle bir bütçe yok." onRetry={() => undefined} />
  if (gov.loading && !gov.data) return <Loading />
  if (gov.error && !gov.data) return <ErrorState message={gov.error} onRetry={gov.reload} />
  const g = gov.data!
  const b = budget!
  const isHolder = g.viewer.offices.includes(holder)
  const available = BigInt(b.balance) - BigInt(b.reserved)
  const grants = g.grants.filter((x) => x.holder === holder)
  const pw = holder === 'MINISTER_PUBLIC_WORKS'

  async function run(name: string, fn: () => Promise<GovernmentDto>, ok: string) {
    setBusy(name)
    setMsg(null)
    try {
      gov.setData(await fn())
      setMsg({ ok: true, text: ok })
      return true
    } catch (e) {
      setMsg({ ok: false, text: errorMessage(e) })
      return false
    } finally {
      setBusy(null)
    }
  }

  async function grant() {
    const n = parseAmount(amount)
    if (!type || !n) return setMsg({ ok: false, text: 'Alıcı ve tutar girin.' })
    if (!(await confirm('Hibe ver', `${formatAkce(n)} ${OFFICE_INFO[holder!].name} bütçesinden ödenecek. Hibeler herkese açık listelenir.`, 'Öde', false))) return
    const ok = await run('grant', () => api.post<GovernmentDto>(`/politics/budgets/${holder}/grants`, { targetType: type, target, amount: n, purpose, idempotencyKey: grantKey.current }), 'Hibe ödendi.')
    if (ok) {
      grantKey.current = newIdempotencyKey()
      setAmount('')
      setPurpose('')
    }
  }

  async function createTender() {
    const max = parseAmount(tMax)
    const hours = Number(tHours)
    if (!max || !Number.isInteger(hours)) return setMsg({ ok: false, text: 'Azami bedel ve süre girin.' })
    const ok = await run('tender', () => api.post<GovernmentDto>('/politics/tenders', { title: tTitle, description: tDesc, maxPrice: max, hours }), 'İhale açıldı; azami bedel bütçede ayrıldı.')
    if (ok) {
      setTTitle('')
      setTDesc('')
      setTMax('')
    }
  }

  async function bid(t: TenderDto) {
    const companyId = bidCompany[t.id] ?? g.viewer.managedCompanies[0]?.id
    const price = parseAmount(bidPrice[t.id] ?? '')
    if (!companyId || !price) return setMsg({ ok: false, text: 'Şirket ve teklif tutarı girin.' })
    await run(`bid-${t.id}`, () => api.post<GovernmentDto>(`/politics/tenders/${t.id}/bid`, { companyId, price }), 'Teklifin kaydedildi.')
  }

  return (
    <Screen edges={['bottom']} testID="budget-screen" refreshing={gov.refreshing} onRefresh={() => void gov.reload()}>
      <Card gold>
        <T variant="title">{OFFICE_INFO[holder].name} bütçesi</T>
        <Row label="Bakiye" value={formatAkce(b.balance)} testID="budget-balance" />
        {pw ? <Row label="Açık ihalelere ayrılan" value={formatAkce(b.reserved)} /> : null}
        <Row label="Makam sahibi" value={b.officeHolder ? <PlayerLink p={b.officeHolder} /> : 'Boş'} />
        <T variant="caption">Bütçe yalnızca Meclisin bütçe kanunuyla dolar. Makam sahibi kendine, yöneticisi ya da hissedarı olduğu şirketlere, sahibi ya da çalışanı olduğu yayın kuruluşlarına ve yönetiminde olduğu kulüplere hibe veremez.</T>
      </Card>

      {msg ? <Banner tone={msg.ok ? 'success' : 'danger'} text={msg.text} testID={msg.ok ? 'budget-ok' : 'budget-error'} /> : null}

      {isHolder && b.targets.length ? (
        <>
          <SectionHeader title="Hibe ver" />
          <Card testID="grant-form">
            <Row label="Kullanılabilir" value={formatAkce(available.toString())} />
            <Choice options={b.targets.map((t) => ({ value: t, label: TARGET_LABEL[t] }))} value={type ?? ''} onChange={(t) => { setTargetType(t as TargetType); setTarget('') }} testIDPrefix="grant-type" />
            {type === 'PLAYER' ? (
              <Field label="Oyuncu adı" value={target} onChangeText={setTarget} autoCapitalize="none" testID="grant-target" />
            ) : list.loading ? (
              <Loading />
            ) : list.data?.length ? (
              <Choice options={list.data.map((x) => ({ value: x.id, label: x.name }))} value={target} onChange={setTarget} testIDPrefix="grant-target" />
            ) : (
              <T variant="caption">Hibe verilebilecek {type ? TARGET_LABEL[type].toLocaleLowerCase('tr-TR') : 'kuruluş'} yok.</T>
            )}
            <Field label={`Tutar (ak, en fazla ${formatAkce(GRANT_MAX)})`} value={amount} onChangeText={(t) => setAmount(t.replace(/[^\d.]/g, ''))} keyboardType="number-pad" testID="grant-amount" />
            <Field label="Amaç" value={purpose} onChangeText={setPurpose} maxLength={140} placeholder="ör. Kasaba meydanı onarımı" testID="grant-purpose" />
            <Button title="Hibeyi öde" onPress={grant} loading={busy === 'grant'} testID="grant-submit" />
          </Card>
        </>
      ) : null}

      {pw && isHolder ? (
        <>
          <SectionHeader title="İhale aç" />
          <Card testID="tender-form">
            <T variant="caption">Şirketler azami bedelin altında teklif verir; süre bitince en düşük teklif kazanır ve bedel bütçeden şirkete ödenir. Senin yönettiğin şirketler teklif veremez.</T>
            <Field label="Başlık" value={tTitle} onChangeText={setTTitle} maxLength={120} testID="tender-title" />
            <Field label="Açıklama" value={tDesc} onChangeText={setTDesc} maxLength={1000} multiline testID="tender-desc" />
            <Field label="Azami bedel (ak)" value={tMax} onChangeText={(t) => setTMax(t.replace(/[^\d.]/g, ''))} keyboardType="number-pad" testID="tender-max" />
            <Field label={`Süre (saat, ${TENDER_MIN_HOURS}–${TENDER_MAX_HOURS})`} value={tHours} onChangeText={(t) => setTHours(t.replace(/\D/g, ''))} keyboardType="number-pad" testID="tender-hours" />
            <Button title="İhaleyi aç" onPress={createTender} loading={busy === 'tender'} testID="tender-submit" />
          </Card>
        </>
      ) : null}

      {pw ? (
        <>
          <SectionHeader title={`İhaleler (${g.tenders.length})`} />
          <Card testID="tender-list">
            {g.tenders.length ? (
              g.tenders.map((t, i) => (
                <View key={t.id} style={{ gap: space.xs }}>
                  {i > 0 ? <Divider /> : null}
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
                    <T variant="heading" style={{ flex: 1 }}>
                      {t.title}
                    </T>
                    <Badge text={TENDER_STATUS_INFO[t.status]} tone={t.status === 'OPEN' ? 'gold' : t.status === 'AWARDED' ? 'success' : 'muted'} />
                  </View>
                  {t.description ? <T variant="caption">{t.description}</T> : null}
                  <T variant="caption">
                    Azami {formatAkce(t.maxPrice)} · {t.bids} teklif · {t.status === 'OPEN' ? `${formatDateTime(t.closesAt)} kapanır` : formatRelative(t.closesAt)}
                  </T>
                  {t.winner ? (
                    <T variant="body">
                      Kazanan: {t.winner.company.name} · {formatAkce(t.winner.price)}
                    </T>
                  ) : null}
                  {t.myBids.map((m) => (
                    <T key={m.companyId} variant="caption">
                      Teklifin: {m.companyName} · {formatAkce(m.price)}
                    </T>
                  ))}
                  {t.status === 'OPEN' && g.viewer.managedCompanies.length && !isHolder ? (
                    <View style={{ gap: space.sm }}>
                      {g.viewer.managedCompanies.length > 1 ? (
                        <Choice options={g.viewer.managedCompanies.map((c) => ({ value: c.id, label: c.name }))} value={bidCompany[t.id] ?? g.viewer.managedCompanies[0]!.id} onChange={(v) => setBidCompany((x) => ({ ...x, [t.id]: v }))} testIDPrefix="bid-company" />
                      ) : null}
                      <Field label="Teklif (ak)" value={bidPrice[t.id] ?? ''} onChangeText={(v) => setBidPrice((x) => ({ ...x, [t.id]: v.replace(/[^\d.]/g, '') }))} keyboardType="number-pad" testID="bid-price" />
                      <Button title="Teklif ver" variant="outline" onPress={() => bid(t)} loading={busy === `bid-${t.id}`} testID="bid-submit" />
                    </View>
                  ) : null}
                </View>
              ))
            ) : (
              <T variant="caption">Henüz ihale açılmadı.</T>
            )}
          </Card>
        </>
      ) : null}

      {b.targets.length ? (
        <>
          <SectionHeader title={`Hibeler (${grants.length})`} />
          <Card testID="grant-list">
            {grants.length ? (
              grants.map((x) => (
                <Row key={x.id} label={`${x.target.name} (${TARGET_LABEL[x.target.type]}) · ${x.purpose}`} value={`${formatAkce(x.amount)} · ${formatRelative(x.createdAt)}`} />
              ))
            ) : (
              <T variant="caption">Bu bütçeden henüz hibe verilmedi.</T>
            )}
          </Card>
        </>
      ) : null}
    </Screen>
  )
}
