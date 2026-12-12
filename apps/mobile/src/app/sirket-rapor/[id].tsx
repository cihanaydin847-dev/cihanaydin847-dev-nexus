import { router, useLocalSearchParams } from 'expo-router'
import { useRef, useState } from 'react'
import { View } from 'react-native'
import { formatAkce, type CompanyDto, type CompanyReportDto, type LedgerLineDto } from '@hanedan/shared'
import { Choice } from '@/components/Dynasty'
import { TransactionRow } from '@/components/Lists'
import { Banner, Button, Card, Divider, ErrorState, Field, Loading, Row, Screen, SectionHeader, T } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { confirm, newIdempotencyKey } from '@/lib/confirm'
import { parseAmount } from '@/lib/format'
import { useSession } from '@/lib/session'
import { useApi } from '@/lib/useApi'
import { colors, space } from '@/theme'

export default function CompanyFinance() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const [days, setDays] = useState<'7' | '30'>('7')
  const company = useApi<CompanyDto>(`/companies/${id}`)
  const report = useApi<CompanyReportDto>(`/companies/${id}/report?days=${days}`)
  const st = useApi<LedgerLineDto[]>(`/companies/${id}/statement?limit=30`)
  const { reload: reloadSession } = useSession()
  const [amount, setAmount] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const key = useRef(newIdempotencyKey())
  if ((report.loading && !report.data) || (company.loading && !company.data)) return <Loading />
  if (report.error && !report.data) return <ErrorState message={report.error} onRetry={report.reload} />
  const r = report.data!
  const c = company.data

  async function deposit() {
    const n = parseAmount(amount)
    if (!n) return setMsg({ ok: false, text: 'Geçerli bir tutar girin' })
    if (!(await confirm('Sermaye koy', `${formatAkce(n)} ana hesabından ${c?.name ?? 'şirket'} kasasına geçecek. Bu para kâr payı ya da tasfiye olmadan geri alınamaz.`, 'Aktar', false))) return
    setBusy(true)
    setMsg(null)
    try {
      company.setData(await api.post<CompanyDto>(`/companies/${id}/deposit`, { amount: n, idempotencyKey: key.current }))
      key.current = newIdempotencyKey()
      setAmount('')
      setMsg({ ok: true, text: `${formatAkce(n)} şirket kasasına aktarıldı.` })
      void report.reload()
      void st.reload()
      void reloadSession()
    } catch (e) {
      setMsg({ ok: false, text: errorMessage(e) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Screen edges={['bottom']} testID="company-finance-screen" refreshing={report.refreshing} onRefresh={() => void Promise.all([report.reload(), st.reload(), company.reload()])}>
      <Card gold>
        <Row label="Şirket kasası" value={<T variant="heading" style={{ color: colors.goldBright }} testID="finance-balance">{formatAkce(r.balance)}</T>} />
        {c?.treasury ? <T variant="caption">Hesap {c.treasury.number}</T> : null}
      </Card>
      {c?.status === 'ACTIVE' ? (
        <Card>
          <View style={{ gap: space.sm }}>
            <Field label="Sermaye koy (ak)" value={amount} onChangeText={(v) => setAmount(v.replace(/[^\d.]/g, ''))} keyboardType="number-pad" testID="deposit-amount" />
            {msg ? <Banner tone={msg.ok ? 'success' : 'danger'} text={msg.text} testID={msg.ok ? 'deposit-ok' : 'deposit-error'} /> : null}
            <Button title="Kasaya aktar" onPress={deposit} loading={busy} testID="deposit-submit" />
            <T variant="caption">Kasadan para yalnızca maaş, sözleşme ödemesi, başka şirketten alım, kâr payı ve tasfiyeyle çıkar; yöneticiler kasayı kendilerine aktaramaz.</T>
          </View>
        </Card>
      ) : null}

      <SectionHeader title="Gelir ve gider" />
      <Choice options={[{ value: '7' as const, label: 'Son 7 gün' }, { value: '30' as const, label: 'Son 30 gün' }]} value={days} onChange={setDays} testIDPrefix="report-days" />
      <Card testID="company-report">
        <T variant="label">Gelirler</T>
        {r.income.length ? r.income.map((x) => <Row key={x.type} label={x.label} value={formatAkce(x.amount)} />) : <T variant="caption">Gelir yok.</T>}
        <Divider />
        <T variant="label">Giderler</T>
        {r.expense.length ? r.expense.map((x) => <Row key={x.type} label={x.label} value={formatAkce(x.amount)} />) : <T variant="caption">Gider yok.</T>}
        <Divider />
        <Row label="Toplam gelir" value={formatAkce(r.totalIncome)} testID="report-income" />
        <Row label="Toplam gider" value={formatAkce(r.totalExpense)} testID="report-expense" />
        <Row label="Net" value={<T variant="heading" style={{ color: r.net.startsWith('-') ? colors.danger : colors.success }} testID="report-net">{formatAkce(r.net)}</T>} />
      </Card>

      <SectionHeader title="Kasa hareketleri" />
      <Card testID="company-statement">
        {st.data?.length ? (
          st.data.map((tx, i) => (
            <View key={tx.id}>
              {i > 0 ? <Divider /> : null}
              <TransactionRow tx={tx} onPress={() => router.push(`/islem/${tx.transactionId}`)} />
            </View>
          ))
        ) : st.error ? (
          <ErrorState message={st.error} onRetry={st.reload} />
        ) : (
          <T variant="caption">Hareket yok.</T>
        )}
      </Card>
    </Screen>
  )
}
