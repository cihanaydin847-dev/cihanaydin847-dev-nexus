import { router, useLocalSearchParams } from 'expo-router'
import { View } from 'react-native'
import { COMPANY_ROLE_INFO, formatAkce, type CompanyDto, type MyCompaniesDto } from '@hanedan/shared'
import { ProductCard, SectorIcon, sectorName } from '@/components/Companies'
import { NavRow } from '@/components/Dynasty'
import { Stars } from '@/components/Career'
import { Badge, Card, Divider, EmptyState, ErrorState, Loading, Row, Screen, SectionHeader, T } from '@/components/ui'
import { formatDate } from '@/lib/format'
import { useSession } from '@/lib/session'
import { useApi, useRefreshOnFocus } from '@/lib/useApi'
import { colors, space } from '@/theme'

export default function CompanyScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { data: c, error, loading, refreshing, reload } = useApi<CompanyDto>(`/companies/${id}`)
  const mine = useApi<MyCompaniesDto>('/companies/mine')
  const { reload: reloadSession } = useSession()
  useRefreshOnFocus(reload, !!c)
  if (loading && !c) return <Loading />
  if (error && !c) return <ErrorState message={error} onRetry={reload} />
  if (!c) return null
  const active = c.status === 'ACTIVE'
  const insider = c.viewer.isShareholder || c.viewer.role !== null
  const buyers = (mine.data?.managed ?? []).filter((m) => m.id !== c.id).map((m) => ({ id: m.id, name: m.name }))

  return (
    <Screen edges={['bottom']} testID="company-screen" refreshing={refreshing} onRefresh={reload}>
      <Card gold>
        <View style={{ flexDirection: 'row', gap: space.md, alignItems: 'center' }}>
          <SectorIcon sector={c.sector} size={52} />
          <View style={{ flex: 1, gap: 2 }}>
            <T variant="title" style={{ fontSize: 22 }} testID="company-title">
              {c.name}
            </T>
            <T variant="caption">
              {sectorName(c.sector)} · kuruluş {formatDate(c.createdAt)}
            </T>
          </View>
          {active ? <Badge text={`İtibar ${c.reputation}`} /> : <Badge text="Kapandı" tone="crimson" />}
        </View>
        {c.description ? <T variant="body" style={{ fontSize: 14 }}>{c.description}</T> : null}
        <Row label="Genel müdür" value={c.ceo ? c.ceo.username : '—'} testID="company-ceo" />
        <Row label="Kurucu" value={c.founder.username} />
        <Row label="Çalışanlar" value={`${c.employees} kişi`} testID="company-employees" />
        <Row label="Günlük satış kapasitesi" value={`${c.capacity.usedToday}/${c.capacity.daily}`} testID="company-capacity" />
        <Row label="Sözleşme kapasitesi" value={`${c.capacity.activeContracts}/${c.capacity.contracts}`} />
        <Row label="Son hisse fiyatı" value={c.lastPrice ? formatAkce(c.lastPrice) : 'İşlem yok'} />
        {c.marketCap ? <Row label="Piyasa değeri" value={formatAkce(c.marketCap)} /> : null}
        <Row label="İşveren puanı" value={<Stars rating={c.rating} count={c.reviewCount} />} />
        {c.treasury ? <Row label="Şirket kasası" value={<T variant="heading" style={{ color: colors.goldBright }} testID="company-treasury">{formatAkce(c.treasury.balance)}</T>} /> : null}
        {c.viewer.role || c.viewer.shares ? (
          <T variant="caption" testID="company-viewer">
            {[c.viewer.role ? COMPANY_ROLE_INFO[c.viewer.role] : null, c.viewer.shares ? `${c.viewer.shares} hisse` : null, c.viewer.controls ? 'kontrol sende' : null].filter(Boolean).join(' · ')}
          </T>
        ) : null}
      </Card>

      {active ? (
        <Card testID="company-nav">
          <NavRow icon="chart-line" title="Hisse" text={c.viewer.shares ? 'Hisse sat, devret; emirler ve son işlemler' : 'Satıştaki hisseleri al, ortak ol'} onPress={() => router.push(`/hisse/${c.id}`)} testID="nav-company-shares" />
          {c.viewer.canManage ? (
            <>
              <Divider />
              <NavRow icon="cog-outline" title="Yönetim" text="Ürünler, yöneticiler, çalışan alımı, tanıtım" onPress={() => router.push(`/sirket-yonet/${c.id}`)} testID="nav-company-manage" />
            </>
          ) : null}
          {insider ? (
            <>
              <Divider />
              <NavRow icon="forum-outline" title="Şirket sohbeti" text="Yöneticiler, ortaklar ve çalışanlar" onPress={() => router.push(`/sohbet/company:${c.id}`)} testID="nav-company-chat" />
              <Divider />
              <NavRow icon="gavel" title="Ortaklar kurulu" text="Genel müdür, kâr payı ve tasfiye oylamaları" onPress={() => router.push(`/sirket-kararlar/${c.id}`)} testID="nav-company-proposals" />
              <Divider />
              <NavRow icon="finance" title="Kasa ve gelir-gider" text="Sermaye koy, rapor ve hesap dökümü" onPress={() => router.push(`/sirket-rapor/${c.id}`)} testID="nav-company-report" />
            </>
          ) : null}
          <Divider />
          <NavRow icon="file-sign" title="Sözleşme teklif et" text="Bu şirketle tedarik, hizmet ya da iş birliği anlaşması" onPress={() => router.push({ pathname: '/sozlesme-yeni', params: { counterparty: c.name, counterpartyType: 'COMPANY' } })} testID="nav-company-contract" />
        </Card>
      ) : (
        <T variant="caption">Şirket {c.dissolvedAt ? formatDate(c.dissolvedAt) : ''} tarihinde ortaklar kurulu kararıyla tasfiye edildi; kasası ortaklara dağıtıldı.</T>
      )}

      <SectionHeader title="Ürün ve hizmetler" />
      <View style={{ gap: space.sm }} testID="company-products">
        {c.products.length ? (
          c.products.map((p) => <ProductCard key={p.id} p={p} companyName={c.name} buyers={buyers} canBuy={active && !c.viewer.canManage} onBought={() => { void reload(); void reloadSession() }} />)
        ) : (
          <Card>
            <EmptyState icon="storefront-outline" title="Satışta ürün yok" text={c.viewer.canManage ? 'Yönetim ekranından ürün ya da hizmet ekle.' : 'Şirket henüz satışa ürün çıkarmadı.'} />
          </Card>
        )}
        {c.viewer.canManage && c.products.length ? <T variant="caption">Yöneticisi olduğun şirketten kendi adına alım yapamazsın.</T> : null}
      </View>

      <SectionHeader title={`Ortaklar (${c.shareholders.length})`} />
      <Card testID="company-shareholders">
        {c.shareholders.length ? (
          c.shareholders.map((h, i) => (
            <View key={h.player.id}>
              {i > 0 ? <Divider /> : null}
              <Row label={h.player.username} value={`${h.shares} hisse · ${h.percent}`} />
            </View>
          ))
        ) : (
          <T variant="caption">Şirket kapandığı için ortaklık kaydı yok.</T>
        )}
      </Card>

      {c.managers.length ? (
        <>
          <SectionHeader title="Yöneticiler" />
          <Card>
            {c.managers.map((m, i) => (
              <View key={m.id}>
                {i > 0 ? <Divider /> : null}
                <Row label={m.username} value="Yönetici" />
              </View>
            ))}
          </Card>
        </>
      ) : null}
    </Screen>
  )
}
