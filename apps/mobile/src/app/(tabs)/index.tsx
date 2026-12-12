import { router, useFocusEffect } from 'expo-router'
import { useCallback, useRef } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import { formatAkce, type HomeDto } from '@hanedan/shared'
import { Emblem } from '@/components/Emblem'
import { NotificationRow, TaskRow, TransactionRow, WorldEventRow } from '@/components/Lists'
import { SeasonCard } from '@/components/SeasonCard'
import { ArticleRow } from '@/components/MediaSports'
import { Card, Divider, EmptyState, ErrorState, Icon, Loading, Screen, SectionHeader, T } from '@/components/ui'
import { useApi } from '@/lib/useApi'
import { useRealtime, useRealtimeEvent } from '@/lib/realtime'
import { colors, fonts, radius, space } from '@/theme'

export default function Home() {
  const { data, error, loading, refreshing, reload } = useApi<HomeDto>('/home')
  const rt = useRealtime()
  const unread = rt.status === 'online' ? rt.unread : (data?.unreadNotifications ?? 0)

  // Canlı olaylar: bakiye, bildirim, dünya gündemi değişince ana sayfa sunucudan tazelenir (art arda gelenler birleştirilir)
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null)
  const soon = () => {
    if (pending.current) return
    pending.current = setTimeout(() => {
      pending.current = null
      void reloadRef.current()
    }, 400)
  }
  useRealtimeEvent('economy:transaction', soon)
  useRealtimeEvent('notification:new', soon)
  useRealtimeEvent('world:event', soon)
  useRealtimeEvent('media:article_published', soon)

  // Ekrana her dönüşte (ör. profil düzenledikten sonra) verileri tazele
  // Sekmeye geri dönüldüğünde sunucudan tazele (ilk yükleme sürerken tekrar istek atma)
  const loadedRef = useRef(false)
  loadedRef.current = !!data
  const reloadRef = useRef(reload)
  reloadRef.current = reload
  useFocusEffect(
    useCallback(() => {
      if (loadedRef.current) void reloadRef.current()
    }, []),
  )

  if (loading && !data) return <Screen scroll={false}><Loading /></Screen>
  if (error && !data) return <Screen scroll={false}><ErrorState message={error} onRetry={reload} /></Screen>
  if (!data) return null
  const { profile, account, season, stats } = data

  return (
    <Screen refreshing={refreshing} onRefresh={reload} testID="home-screen">
      {/* Başlık: oyuncu özeti */}
      <View style={s.header}>
        <Pressable onPress={() => router.push('/profil')} accessibilityRole="button" accessibilityLabel="Profilim">
          <Emblem index={profile.avatar} size={48} />
        </Pressable>
        <View style={{ flex: 1, gap: 2 }}>
          <T variant="heading" numberOfLines={1} testID="home-username">
            {profile.username}
          </T>
          <T variant="caption" numberOfLines={1}>Vatandaş No. {profile.citizenNo} · {profile.dynasty ? `${profile.dynasty.name} · ${profile.dynasty.roleName}` : 'Hanedansız'}</T>
        </View>
        <Pressable onPress={() => router.push('/bildirimler')} style={s.bell} accessibilityRole="button" accessibilityLabel={`Bildirimler, ${unread} okunmamış`} testID="bell">
          <Icon name="bell-outline" size={22} color={colors.text} />
          {unread > 0 ? (
            <View style={s.badge}>
              <T variant="caption" style={s.badgeText} testID="unread-count">
                {unread > 9 ? '9+' : String(unread)}
              </T>
            </View>
          ) : null}
        </Pressable>
      </View>

      {/* Servet ve güç değerleri */}
      <Card gold testID="wealth-card">
        <T variant="label">Servet</T>
        <T variant="display" style={{ fontSize: 30, color: colors.goldBright, letterSpacing: 0.5 }} testID="home-balance">
          {formatAkce(account.balance)}
        </T>
        <T variant="caption">Banka hesabı {account.number}</T>
        <Divider />
        <View style={s.stats}>
          <Stat label="Prestij" value={profile.prestige} icon="trophy-outline" />
          <Stat label="İtibar" value={profile.reputation} icon="star-outline" />
          <Stat label="Sadakat" value={profile.loyalty} icon="heart-outline" suffix="/100" />
        </View>
      </Card>

      <SeasonCard season={season} />

      {/* Hanedan bilgisi */}
      <Pressable onPress={() => router.push('/hanedan')} accessibilityRole="button" testID="home-dynasty-card">
        <Card>
          <View style={s.rowBetween}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
              <Icon name="shield-crown" color={colors.gold} />
              <T variant="heading">Hanedan</T>
            </View>
            <Icon name="chevron-right" color={colors.textMuted} />
          </View>
          {profile.dynasty ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
              <Emblem index={profile.dynasty.emblem} size={40} />
              <View style={{ flex: 1, gap: 2 }}>
                <T variant="body" style={{ fontSize: 15 }} numberOfLines={1}>
                  {profile.dynasty.name}
                </T>
                <T variant="caption">Görevin: {profile.dynasty.roleName}</T>
              </View>
            </View>
          ) : (
            <T variant="body" style={{ color: colors.textSecondary, fontSize: 14 }}>
              Henüz bir hanedana bağlı değilsin. Bir hanedana katıl ya da kendi hanedanını kur.
            </T>
          )}
        </Card>
      </Pressable>

      <SectionHeader title="Aktif görevler" />
      <Card>
        {data.tasks.map((t, i) => (
          <View key={t.id}>
            {i > 0 ? <Divider /> : null}
            <TaskRow task={t} />
          </View>
        ))}
      </Card>

      <SectionHeader title="Son işlemler" action="Tümü" onAction={() => router.push('/hesap-dokumu')} />
      <Card>
        {data.recentTransactions.length === 0 ? (
          <EmptyState icon="swap-horizontal" title="Henüz işlem yok" />
        ) : (
          data.recentTransactions.map((tx, i) => (
            <View key={tx.id}>
              {i > 0 ? <Divider /> : null}
              <TransactionRow tx={tx} />
            </View>
          ))
        )}
      </Card>

      <SectionHeader title="Bildirimler" action="Tümü" onAction={() => router.push('/bildirimler')} />
      <Card>
        {data.notifications.length === 0 ? (
          <EmptyState icon="bell-outline" title="Bildirim yok" />
        ) : (
          data.notifications.slice(0, 3).map((n, i) => (
            <View key={n.id}>
              {i > 0 ? <Divider /> : null}
              <NotificationRow n={n} />
            </View>
          ))
        )}
      </Card>

      <SectionHeader title="Dünya gündemi" action="Dünya" onAction={() => router.push('/dunya')} />
      <Card testID="agenda-card">
        <View style={s.worldStats}>
          <MiniStat label="Vatandaş" value={stats.citizens} />
          <MiniStat label="Çevrimiçi" value={stats.onlineNow ?? 0} />
          <MiniStat label="Hanedan" value={stats.dynasties} />
        </View>
        <Divider />
        {data.agenda.length === 0 ? (
          <EmptyState icon="earth" title="Gündem sessiz" text="Oyuncular harekete geçtikçe olaylar burada görünecek." />
        ) : (
          data.agenda.slice(0, 5).map((e, i) => (
            <View key={e.id}>
              {i > 0 ? <Divider /> : null}
              <WorldEventRow e={e} />
            </View>
          ))
        )}
      </Card>

      <SectionHeader title="Son haberler" action="Medya" onAction={() => router.push('/medya')} />
      <Card testID="home-news">
        {data.latestNews.length ? (
          data.latestNews.map((a, i) => (
            <View key={a.id}>
              {i > 0 ? <Divider /> : null}
              <ArticleRow a={a} testID="home-article" />
            </View>
          ))
        ) : (
          <EmptyState icon="newspaper-variant-outline" title="Henüz haber yok" text="Haberleri oyuncuların kurduğu medya kuruluşları yazar." />
        )}
      </Card>
    </Screen>
  )
}

function Stat({ label, value, icon, suffix }: { label: string; value: number; icon: 'trophy-outline' | 'star-outline' | 'heart-outline'; suffix?: string }) {
  return (
    <View style={{ flex: 1, gap: 4 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
        <Icon name={icon} size={14} color={colors.textMuted} />
        <T variant="caption">{label}</T>
      </View>
      <T variant="number" style={{ fontSize: 18 }}>
        {value}
        {suffix ? <T variant="caption">{suffix}</T> : null}
      </T>
    </View>
  )
}

function MiniStat({ label, value }: { label: string; value: number }) {
  return (
    <View style={{ flex: 1, alignItems: 'center', gap: 2 }}>
      <T variant="number" style={{ fontSize: 18 }}>
        {value}
      </T>
      <T variant="caption" numberOfLines={1}>
        {label}
      </T>
    </View>
  )
}

const s = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  bell: { width: 44, height: 44, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  badge: { position: 'absolute', top: 5, right: 5, minWidth: 17, height: 17, borderRadius: 9, backgroundColor: colors.crimson, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 3 },
  badgeText: { color: '#fff', fontSize: 10, fontFamily: fonts.bold, lineHeight: 13 },
  stats: { flexDirection: 'row', gap: space.md },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.md },
  worldStats: { flexDirection: 'row' },
})
