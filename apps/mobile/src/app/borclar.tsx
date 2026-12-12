import { router } from 'expo-router'
import { Pressable, View } from 'react-native'
import { LOAN_STATUS_INFO, formatAkce, type DebtsDto } from '@hanedan/shared'
import { Card, Divider, ErrorState, Loading, Row, Screen, SectionHeader, T } from '@/components/ui'
import { useApi, useRefreshOnFocus } from '@/lib/useApi'
import { colors } from '@/theme'

export default function Debts() {
  const { data: d, error, loading, refreshing, reload } = useApi<DebtsDto>('/bank/debts')
  useRefreshOnFocus(reload, !!d)
  if (loading && !d) return <Loading />
  if (error && !d) return <ErrorState message={error} onRetry={reload} />
  if (!d) return null
  const empty = (t: string) => <T variant="caption">{t}</T>
  return (
    <Screen edges={['bottom']} testID="debts-screen" refreshing={refreshing} onRefresh={reload}>
      <Card gold>
        <Row label="Toplam borcun" value={<T variant="heading" style={{ color: d.totalDebt === '0' ? colors.text : colors.danger }} testID="total-debt">{formatAkce(d.totalDebt)}</T>} />
        <Row label="Toplam alacağın" value={<T variant="heading" style={{ color: colors.success }} testID="total-claims">{formatAkce(d.totalClaims)}</T>} />
        <T variant="caption">Borçlar otomatik tahsil edilir: kredi taksitleri her gün, ödenmemiş maaşlar işverenin hesabına para girdikçe.</T>
      </Card>

      <SectionHeader title="Kredi borçlarım" />
      <Card>
        {d.loansOwed.length
          ? d.loansOwed.map((l, i) => (
              <Pressable key={l.loanId} onPress={() => router.push(`/kredi/${l.loanId}`)} accessibilityRole="button">
                {i > 0 ? <Divider /> : null}
                <Row label={`${l.counterparty} · ${LOAN_STATUS_INFO[l.status]}`} value={`${formatAkce(l.remaining)}${l.overdue !== '0' ? ` (gecikme ${formatAkce(l.overdue)})` : ''}`} />
              </Pressable>
            ))
          : empty('Kredi borcun yok.')}
      </Card>

      <SectionHeader title="Kredi alacaklarım" />
      <Card>
        {d.loansReceivable.length
          ? d.loansReceivable.map((l, i) => (
              <Pressable key={l.loanId} onPress={() => router.push(`/kredi/${l.loanId}`)} accessibilityRole="button">
                {i > 0 ? <Divider /> : null}
                <Row label={`${l.counterparty} · ${LOAN_STATUS_INFO[l.status]}`} value={formatAkce(l.remaining)} />
              </Pressable>
            ))
          : empty('Kredi alacağın yok.')}
      </Card>

      <SectionHeader title="Ödenmemiş maaş alacaklarım" />
      <Card>
        {d.salaryClaims.length
          ? d.salaryClaims.map((c, i) => (
              <View key={c.contractId}>
                {i > 0 ? <Divider /> : null}
                <Row label={`${c.employer}${c.active ? '' : ' (sözleşme bitti)'}`} value={formatAkce(c.owed)} />
              </View>
            ))
          : empty('Ödenmemiş maaş alacağın yok.')}
      </Card>

      <SectionHeader title="Ödenmemiş maaş borçları (işveren)" />
      <Card>
        {d.salaryDebts.length
          ? d.salaryDebts.map((c, i) => (
              <View key={c.contractId}>
                {i > 0 ? <Divider /> : null}
                <Row label={`${c.employee} · ${c.employer}${c.active ? '' : ' (sözleşme bitti)'}`} value={formatAkce(c.owed)} />
              </View>
            ))
          : empty('İşveren olarak ödenmemiş maaş borcun yok.')}
      </Card>
    </Screen>
  )
}
