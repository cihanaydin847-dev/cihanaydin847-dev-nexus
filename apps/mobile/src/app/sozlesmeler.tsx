import { router } from 'expo-router'
import { View } from 'react-native'
import type { TradeContractDto } from '@hanedan/shared'
import { TradeContractRow } from '@/components/Companies'
import { Button, Card, Divider, EmptyState, ErrorState, Loading, Screen, SectionHeader, T } from '@/components/ui'
import { useApi, useRefreshOnFocus } from '@/lib/useApi'

export default function TradeContracts() {
  const list = useApi<TradeContractDto[]>('/contracts/mine')
  useRefreshOnFocus(list.reload, !!list.data)
  if (list.loading && !list.data) return <Loading />
  if (list.error && !list.data) return <ErrorState message={list.error} onRetry={list.reload} />
  const rows = list.data ?? []
  const groups: Array<{ title: string; testID: string; items: TradeContractDto[] }> = [
    { title: 'Yanıt bekleyenler', testID: 'trade-pending', items: rows.filter((c) => c.status === 'PROPOSED') },
    { title: 'Yürürlükte', testID: 'trade-active', items: rows.filter((c) => c.status === 'ACTIVE') },
    { title: 'Geçmiş', testID: 'trade-past', items: rows.filter((c) => c.status !== 'PROPOSED' && c.status !== 'ACTIVE') },
  ]

  return (
    <Screen edges={['bottom']} testID="trade-contracts-screen" refreshing={list.refreshing} onRefresh={list.reload}>
      <T variant="caption">
        Ticari sözleşmeler oyuncular ve şirketler arasında taksitli ödeme anlaşmalarıdır (tedarik, hizmet, iş birliği). Kabulde ilk taksit hemen, kalanlar her gün otomatik ödenir. Ödeyen iki kez üst üste ödeyemezse sözleşme ihlal edilmiş sayılır ve itibarı düşer.
      </T>
      <Button title="Yeni sözleşme teklif et" icon="file-sign" onPress={() => router.push('/sozlesme-yeni')} testID="new-trade-contract" />
      {rows.length ? (
        groups.map((g) =>
          g.items.length ? (
            <View key={g.testID}>
              <SectionHeader title={g.title} />
              <Card testID={g.testID}>
                {g.items.map((c, i) => (
                  <View key={c.id}>
                    {i > 0 ? <Divider /> : null}
                    <TradeContractRow c={c} />
                  </View>
                ))}
              </Card>
            </View>
          ) : null,
        )
      ) : (
        <Card>
          <EmptyState icon="file-sign" title="Sözleşmen yok" text="Bir oyuncuya ya da şirkete sözleşme teklif edebilirsin." />
        </Card>
      )}
    </Screen>
  )
}
