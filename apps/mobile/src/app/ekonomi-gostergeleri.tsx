import { formatAkce, formatRate, type EconomyOverviewDto } from '@hanedan/shared'
import { Badge, Card, Divider, ErrorState, Loading, Row, Screen, SectionHeader, T } from '@/components/ui'
import { formatDate } from '@/lib/format'
import { useApi } from '@/lib/useApi'

export default function Indicators() {
  const { data: e, error, loading, refreshing, reload } = useApi<EconomyOverviewDto>('/bank/economy')
  if (loading && !e) return <Loading />
  if (error && !e) return <ErrorState message={error} onRetry={reload} />
  if (!e) return null
  return (
    <Screen edges={['bottom']} testID="indicators-screen" refreshing={refreshing} onRefresh={reload}>
      <Card gold>
        <Row label="Toplam para arzı" value={<T variant="heading" testID="money-supply">{formatAkce(e.moneySupply)}</T>} />
        <Divider />
        <Row label="Oyuncu hesapları" value={formatAkce(e.playerMoney)} />
        <Row label="Hanedan kasaları" value={formatAkce(e.dynastyMoney)} />
        <Row label={`Şirket kasaları (${e.activeCompanies} şirket)`} value={formatAkce(e.companyMoney)} testID="company-money" />
        <Row label="Parti kasaları" value={formatAkce(e.partyMoney)} testID="party-money" />
        <Row label="Devlet bütçeleri (bakanlık ve valilik)" value={formatAkce(e.stateBudgets)} testID="state-budgets" />
        <Row label="Devlet Hazinesi" value={formatAkce(e.stateTreasury)} testID="state-treasury" />
        <Row label="Vatandaş sayısı" value={String(e.citizens)} />
        <Row label="Defter denetimi" value={<Badge text={e.ledgerOk ? 'Dengeli' : 'UYUMSUZLUK'} tone={e.ledgerOk ? 'success' : 'crimson'} />} testID="ledger-status" />
        <T variant="caption">Para yalnızca vatandaşlık başlangıç sermayesiyle Hazine'den çıkar; tüm hesapların toplamı sürekli denetlenir.</T>
      </Card>
      <SectionHeader title="Son 24 saat" />
      <Card>
        <Row label="Toplanan vergi" value={formatAkce(e.taxCollected24h)} />
        <Row label="Transfer hacmi" value={formatAkce(e.transferVolume24h)} />
        <Row label="Ödenen maaş (brüt)" value={formatAkce(e.salaryVolume24h)} />
      </Card>
      <SectionHeader title="Kredi piyasası" />
      <Card>
        <Row label="Açık krediler" value={String(e.activeLoans)} />
        <Row label="Temerrütteki krediler" value={String(e.defaultedLoans)} />
        <Row label="Toplam kalan kredi borcu" value={formatAkce(e.loansOutstanding)} />
      </Card>
      <SectionHeader title="Vergi politikası" />
      <Card>
        <Row label="Transfer vergisi" value={formatRate(e.tax.transferTaxBps)} />
        <Row label="Gelir (maaş) vergisi" value={formatRate(e.tax.incomeTaxBps)} />
        <Row label="Son değişiklik" value={formatDate(e.tax.updatedAt)} />
        <T variant="caption">Oranları yalnızca Meclisin kabul ettiği vergi kanunu yasal sınırlar içinde değiştirir. Hazineden harcama yalnızca bütçe kanunuyla bakanlık ve valilik bütçelerine aktarılarak yapılır.</T>
      </Card>
    </Screen>
  )
}
