import { router } from 'expo-router'
import { useState } from 'react'
import { View } from 'react-native'
import { ARTICLE_CATEGORIES, ARTICLE_CATEGORY_INFO, MEDIA_ROLE_INFO, type ArticleBriefDto, type ArticleCategory, type MyMediaDto, type OutletBriefDto } from '@hanedan/shared'
import { ArticleRow, OutletRow } from '@/components/MediaSports'
import { Choice, NavRow } from '@/components/Dynasty'
import { Button, Card, Divider, EmptyState, ErrorState, Loading, Screen, SectionHeader, T } from '@/components/ui'
import { useApi, useRefreshOnFocus } from '@/lib/useApi'
import { useRealtimeEvent } from '@/lib/realtime'
import { useSession } from '@/lib/session'

export default function MediaHub() {
  const { user } = useSession()
  const mine = useApi<MyMediaDto>('/media/mine')
  const outlets = useApi<OutletBriefDto[]>('/media/outlets?limit=30')
  const [cat, setCat] = useState<ArticleCategory | 'ALL'>('ALL')
  const feed = useApi<ArticleBriefDto[]>(`/media/feed?limit=20${cat !== 'ALL' ? `&category=${cat}` : ''}`)
  const reload = () => Promise.all([mine.reload(), outlets.reload(), feed.reload()])
  useRefreshOnFocus(reload, !!mine.data)
  useRealtimeEvent('media:article_published', (p) => {
    if (cat === 'ALL' || p.article.category === cat) feed.setData((d) => (d && !d.some((x) => x.id === p.article.id) ? [p.article, ...d] : d))
  })

  if (mine.loading && !mine.data) return <Loading />
  if (mine.error && !mine.data) return <ErrorState message={mine.error} onRetry={mine.reload} />
  const m = mine.data!
  const isMod = !!user && user.role !== 'PLAYER'

  return (
    <Screen edges={['bottom']} testID="media-screen" refreshing={mine.refreshing || feed.refreshing} onRefresh={() => void reload()}>
      <T variant="caption">
        Gazete, televizyon ve haber sitelerini yalnızca oyuncular kurar; haberleri kadrodaki yazarlar yazar, editörler yayımlar. Gelir abonelik ve reklamdan gelir. Gerçek kişilere ait kişisel veri içeren içerik yayımlanamaz; şikâyet edilen içerik moderatör incelemesine düşer.
      </T>
      <Button title="Yayın kuruluşu kur" icon="plus" onPress={() => router.push('/medya-kur')} testID="go-found-outlet" />
      {isMod ? (
        <Card>
          <NavRow icon="shield-check-outline" title="Moderasyon" text="Şikâyetler ve itirazlar" onPress={() => router.push('/moderasyon')} testID="nav-moderation" />
        </Card>
      ) : null}

      {m.invites.length ? (
        <>
          <SectionHeader title="Kadro davetleri" />
          <Card testID="media-invites">
            {m.invites.map((i, n) => (
              <View key={i.outlet.id}>
                {n > 0 ? <Divider /> : null}
                <OutletRow o={i.outlet} right={MEDIA_ROLE_INFO[i.role]} testID="invite-outlet" />
              </View>
            ))}
          </Card>
        </>
      ) : null}

      <SectionHeader title="Kuruluşlarım" />
      <Card testID="my-outlets">
        {m.owned.length || m.staff.length ? (
          [...m.owned.map((o) => ({ o, r: 'Sahibi' })), ...m.staff.map((o) => ({ o, r: MEDIA_ROLE_INFO[o.role] }))].map(({ o, r }, n) => (
            <View key={o.id}>
              {n > 0 ? <Divider /> : null}
              <OutletRow o={o} right={r} testID="my-outlet" />
            </View>
          ))
        ) : (
          <T variant="caption">Sahibi olduğun ya da kadrosunda çalıştığın bir kuruluş yok.</T>
        )}
      </Card>

      {m.drafts.length ? (
        <>
          <SectionHeader title="Taslaklarım ve bekleyenler" />
          <Card testID="my-drafts">
            {m.drafts.map((a, n) => (
              <View key={a.id}>
                {n > 0 ? <Divider /> : null}
                <ArticleRow a={a} showStatus testID="draft-row" />
              </View>
            ))}
          </Card>
        </>
      ) : null}

      {m.subscriptions.length ? (
        <>
          <SectionHeader title="Takip ettiklerim" />
          <Card>
            {m.subscriptions.map((s, n) => (
              <View key={s.outlet.id}>
                {n > 0 ? <Divider /> : null}
                <OutletRow o={s.outlet} right={s.endsAt ? 'Abone' : 'Takipte'} />
              </View>
            ))}
          </Card>
        </>
      ) : null}

      <SectionHeader title="Son haberler" />
      <Choice options={[{ value: 'ALL' as const, label: 'Tümü' }, ...ARTICLE_CATEGORIES.map((c) => ({ value: c, label: ARTICLE_CATEGORY_INFO[c] }))]} value={cat} onChange={setCat} testIDPrefix="feed-cat" />
      <Card testID="news-feed">
        {feed.loading && !feed.data ? (
          <Loading />
        ) : feed.error ? (
          <ErrorState message={feed.error} onRetry={feed.reload} />
        ) : feed.data?.length ? (
          feed.data.map((a, n) => (
            <View key={a.id}>
              {n > 0 ? <Divider /> : null}
              <ArticleRow a={a} />
            </View>
          ))
        ) : (
          <EmptyState icon="newspaper-variant-outline" title="Henüz haber yok" text="Oyuncuların kurduğu kuruluşlar haber yayımladıkça burada görünecek." />
        )}
      </Card>

      <SectionHeader title="Kuruluş sıralaması" />
      <T variant="caption">Etki puanı = itibar × 2 + abone × 5 + son 30 gün okunma / 10.</T>
      <Card testID="outlet-ranking">
        {outlets.loading && !outlets.data ? (
          <Loading />
        ) : outlets.error ? (
          <ErrorState message={outlets.error} onRetry={outlets.reload} />
        ) : outlets.data?.length ? (
          outlets.data.map((o, n) => (
            <View key={o.id}>
              {n > 0 ? <Divider /> : null}
              <OutletRow o={o} rank={n + 1} />
            </View>
          ))
        ) : (
          <EmptyState icon="newspaper-variant-outline" title="Henüz yayın kuruluşu yok" text="İlk kuruluşu sen kurabilirsin." />
        )}
      </Card>
    </Screen>
  )
}
