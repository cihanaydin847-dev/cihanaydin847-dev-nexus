import { router } from 'expo-router'
import { View } from 'react-native'
import { formatAkce, type MarketRowDto, type ShareOrderDto } from '@hanedan/shared'
import { CompanyRow } from '@/components/Companies'
import { NavRow } from '@/components/Dynasty'
import { Badge, Card, Divider, EmptyState, ErrorState, Loading, Screen, SectionHeader, T } from '@/components/ui'
import { useApi, useRefreshOnFocus } from '@/lib/useApi'
import { colors, space } from '@/theme'

export default function Market() {
  const list = useApi<MarketRowDto[]>('/market')
  const mine = useApi<ShareOrderDto[]>('/market/orders/mine')
  useRefreshOnFocus(() => Promise.all([list.reload(), mine.reload()]), !!list.data)
  if (list.loading && !list.data) return <Loading />
  if (list.error && !list.data) return <ErrorState message={list.error} onRetry={list.reload} />
  const rows = list.data ?? []

  return (
    <Screen edges={['bottom']} testID="market-screen" refreshing={list.refreshing} onRefresh={() => void Promise.all([list.reload(), mine.reload()])}>
      <T variant="caption">
        Hisseleri yalnızca oyuncular satar ve alır; fiyatı satıcı belirler. Alıcı, işlem tutarı üzerinden devlete işlem vergisi öder. Bir şirketin hisselerinin yarıdan fazlasını toplayan oyuncu ortaklar kurulunda tek başına karar alabilir.
      </T>
      {mine.data?.length ? (
        <>
          <SectionHeader title="Satıştaki hisselerim" />
          <Card testID="my-orders">
            {mine.data.map((o, i) => (
              <View key={o.id}>
                {i > 0 ? <Divider /> : null}
                <NavRow icon="tag-outline" title={o.company.name} text={`${o.shares} hisse × ${formatAkce(o.pricePerShare)}`} onPress={() => router.push(`/hisse/${o.company.id}`)} />
              </View>
            ))}
          </Card>
        </>
      ) : null}
      <SectionHeader title="Şirketler" />
      <Card testID="market-list">
        {rows.length ? (
          rows.map((r, i) => (
            <View key={r.company.id} style={{ gap: space.xs }}>
              {i > 0 ? <Divider /> : null}
              <CompanyRow c={r.company} href={`/hisse/${r.company.id}`} testID="market-row" right={r.bestAsk ? `${formatAkce(r.bestAsk)}` : undefined} />
              <View style={{ flexDirection: 'row', gap: space.sm, flexWrap: 'wrap' }}>
                <Badge text={r.sharesForSale ? `${r.sharesForSale} hisse satışta` : 'Satışta hisse yok'} tone={r.sharesForSale ? 'gold' : 'muted'} />
                {r.volume24h ? <Badge text={`24 saatte ${r.volume24h} hisse el değiştirdi`} tone="muted" /> : null}
                {r.change24h ? <T variant="caption" style={{ color: r.change24h.startsWith('-') ? colors.danger : colors.success }}>{r.change24h}</T> : null}
              </View>
            </View>
          ))
        ) : (
          <EmptyState icon="chart-line" title="Borsada şirket yok" text="Şirket kuran oyuncular hisselerini burada satışa çıkarabilir." />
        )}
      </Card>
    </Screen>
  )
}
