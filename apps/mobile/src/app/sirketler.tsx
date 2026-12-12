import { router } from 'expo-router'
import { useEffect, useState } from 'react'
import { View } from 'react-native'
import { COMPANY_ROLE_INFO, type CompanyBriefDto, type MyCompaniesDto, type Sector } from '@hanedan/shared'
import { CompanyRow, SECTOR_OPTIONS } from '@/components/Companies'
import { Choice, NavRow } from '@/components/Dynasty'
import { Button, Card, Divider, EmptyState, ErrorState, Field, Loading, Screen, SectionHeader, T } from '@/components/ui'
import { useApi, useRefreshOnFocus } from '@/lib/useApi'

export default function CompaniesHub() {
  const mine = useApi<MyCompaniesDto>('/companies/mine')
  const [q, setQ] = useState('')
  const [debounced, setDebounced] = useState('')
  const [sector, setSector] = useState<Sector | 'ALL'>('ALL')
  useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 300)
    return () => clearTimeout(t)
  }, [q])
  const params = new URLSearchParams({ limit: '30', ...(debounced ? { q: debounced } : {}), ...(sector !== 'ALL' ? { sector } : {}) })
  const list = useApi<CompanyBriefDto[]>(`/companies?${params.toString()}`)
  useRefreshOnFocus(() => Promise.all([mine.reload(), list.reload()]), !!mine.data)

  if (mine.loading && !mine.data) return <Loading />
  if (mine.error && !mine.data) return <ErrorState message={mine.error} onRetry={mine.reload} />
  const m = mine.data!
  const holdingsOnly = m.holdings.filter((h) => !m.managed.some((x) => x.id === h.id))

  return (
    <Screen edges={['bottom']} testID="companies-screen" refreshing={mine.refreshing || list.refreshing} onRefresh={() => void Promise.all([mine.reload(), list.reload()])}>
      <T variant="caption">
        Şirketleri yalnızca oyuncular kurar ve yönetir. Kurucu tüm hisselerin sahibidir; hisseler piyasada satılabilir ya da devredilebilir. Büyük kararlar (genel müdür, kâr payı, tasfiye) hisselerin çoğunluğuyla alınır. Çalışanı olmayan şirketin satış ve sözleşme kapasitesi düşüktür.
      </T>
      <Button title="Şirket kur" icon="plus" onPress={() => router.push('/sirket-kur')} testID="go-found-company" />
      <Card>
        <NavRow icon="chart-line" title="Hisse piyasası" text="Satıştaki hisseler, son fiyatlar, emirlerin" onPress={() => router.push('/borsa')} testID="nav-market" />
        <Divider />
        <NavRow icon="file-sign" title="Ticari sözleşmeler" text="Tedarik, hizmet ve iş birliği anlaşmaları" onPress={() => router.push('/sozlesmeler')} testID="nav-contracts" />
      </Card>

      <SectionHeader title="Yönettiğim şirketler" />
      <Card testID="managed-companies">
        {m.managed.length ? (
          m.managed.map((c, i) => (
            <View key={c.id}>
              {i > 0 ? <Divider /> : null}
              <CompanyRow c={c} right={COMPANY_ROLE_INFO[c.role]} testID="managed-company" />
            </View>
          ))
        ) : (
          <T variant="caption">Yönettiğin bir şirket yok.</T>
        )}
      </Card>

      {holdingsOnly.length ? (
        <>
          <SectionHeader title="Ortağı olduğum şirketler" />
          <Card testID="held-companies">
            {holdingsOnly.map((c, i) => (
              <View key={c.id}>
                {i > 0 ? <Divider /> : null}
                <CompanyRow c={c} right={c.percent} testID="held-company" />
              </View>
            ))}
          </Card>
        </>
      ) : null}

      <SectionHeader title="Tüm şirketler" />
      <Field label="Ara" value={q} onChangeText={setQ} placeholder="Şirket adı" autoCapitalize="none" testID="company-search" />
      <Choice options={[{ value: 'ALL' as const, label: 'Tümü' }, ...SECTOR_OPTIONS]} value={sector} onChange={setSector} testIDPrefix="sector-filter" />
      <Card testID="company-list">
        {list.loading && !list.data ? (
          <Loading />
        ) : list.error ? (
          <ErrorState message={list.error} onRetry={list.reload} />
        ) : list.data?.length ? (
          list.data.map((c, i) => (
            <View key={c.id}>
              {i > 0 ? <Divider /> : null}
              <CompanyRow c={c} />
            </View>
          ))
        ) : (
          <EmptyState icon="office-building-outline" title="Şirket bulunamadı" text={debounced || sector !== 'ALL' ? 'Aramanı değiştir.' : 'Henüz kimse şirket kurmadı. İlk sen kur.'} />
        )}
      </Card>
    </Screen>
  )
}
