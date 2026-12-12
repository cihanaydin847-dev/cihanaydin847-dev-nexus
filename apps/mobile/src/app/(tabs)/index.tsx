import { router, useFocusEffect } from 'expo-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ImageBackground, Pressable, StyleSheet, View, type ImageSourcePropType } from 'react-native'
import { LinearGradient } from 'expo-linear-gradient'
import { SEASON_LENGTH_DAYS, SEASON_PHASES, formatAkce, type HomeDto, type PoliticsHomeDto } from '@hanedan/shared'
import { Emblem } from '@/components/Emblem'
import { NotificationRow, TaskRow, TransactionRow, WorldEventRow } from '@/components/Lists'
import { ArticleRow } from '@/components/MediaSports'
import { Divider, EmptyState, ErrorState, Icon, Loading, Screen, SectionHeader, T, type IconName } from '@/components/ui'
import { formatRelative, formatRemaining } from '@/lib/format'
import { useApi } from '@/lib/useApi'
import { useRealtime, useRealtimeEvent } from '@/lib/realtime'
import { colors, fonts, radius, space } from '@/theme'

const PALACE = require('../../../assets/scenes/palace.jpg') as ImageSourcePropType
const HALL = require('../../../assets/scenes/parliament-hall.jpg') as ImageSourcePropType
const PARLIAMENT = require('../../../assets/scenes/parliament.jpg') as ImageSourcePropType
const DAY = 86_400_000

export default function Home() {
  const { data, error, loading, refreshing, reload } = useApi<HomeDto>('/home')
  const politics = useApi<PoliticsHomeDto>('/politics')
  const rt = useRealtime()
  const unread = rt.status === 'online' ? rt.unread : (data?.unreadNotifications ?? 0)
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])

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
  useRealtimeEvent('election:result', () => void politics.reload())

  // Sekmeye geri dönüldüğünde sunucudan tazele (ilk yükleme sürerken tekrar istek atma)
  const loadedRef = useRef(false)
  loadedRef.current = !!data
  const reloadRef = useRef(reload)
  reloadRef.current = async () => {
    await Promise.all([reload(), politics.reload()])
  }
  useFocusEffect(
    useCallback(() => {
      if (loadedRef.current) void reloadRef.current()
    }, []),
  )

  if (loading && !data) return <Screen scroll={false}><Loading /></Screen>
  if (error && !data) return <Screen scroll={false}><ErrorState message={error} onRetry={reload} /></Screen>
  if (!data) return null
  const { profile, account, season, stats } = data
  const nextTask = data.tasks.find((t) => !t.done && !t.lockedUntilPhase)
  const headline = data.latestNews[0] ?? null
  const event = data.agenda[0] ?? null
  const seasonEnd = new Date(season.endsAt).getTime()
  const phase = SEASON_PHASES.find((p) => p.id === season.phase.id)
  const phaseEnd = new Date(season.startsAt).getTime() + (phase?.toDay ?? SEASON_LENGTH_DAYS) * DAY

  // Yaklaşan gelişmeler: gerçek seçim takvimi ve sezon finali
  const upcoming: Array<{ key: string; at: number; title: string; text: string; image?: ImageSourcePropType; icon: IconName; onPress: () => void }> = []
  for (const e of politics.data?.elections ?? []) {
    const step =
      e.phase === 'SCHEDULED'
        ? { at: e.candidacyOpensAt, text: 'Adaylık başvuruları açılıyor' }
        : e.phase === 'CANDIDACY'
          ? { at: e.votingOpensAt, text: 'Oy verme başlıyor' }
          : e.phase === 'VOTING'
            ? { at: e.votingClosesAt, text: `Sandık kapanıyor · katılım ${e.turnout}` }
            : null
    if (step) upcoming.push({ key: e.id, at: new Date(step.at).getTime(), title: e.name, text: step.text, image: e.kind === 'PARLIAMENT' ? PARLIAMENT : undefined, icon: e.kind === 'PARLIAMENT' ? 'account-group-outline' : e.kind === 'GOVERNOR' ? 'city-variant-outline' : 'bank-outline', onPress: () => router.push(`/secim/${e.id}`) })
  }
  upcoming.push({ key: 'season-end', at: seasonEnd, title: 'Sezon Finali', text: `Sezon ${season.number} sona eriyor`, icon: 'trophy-outline', onPress: () => router.push('/dunya') })
  upcoming.sort((a, b) => a.at - b.at)

  return (
    <Screen refreshing={refreshing} onRefresh={() => void reloadRef.current()} testID="home-screen" edges={['left', 'right']} padded={false}>
      {/* Kahraman alanı: saray manzarası + oyuncu */}
      <ImageBackground source={PALACE} style={s.hero} imageStyle={{ opacity: 0.85 }} resizeMode="cover" accessibilityIgnoresInvertColors>
        <LinearGradient colors={['rgba(10,12,17,0.85)', 'rgba(10,12,17,0.15)', 'rgba(10,12,17,0.55)', colors.bg]} locations={[0, 0.3, 0.7, 1]} style={StyleSheet.absoluteFill} />
        <View style={s.topBar}>
          <Icon name="crown" size={30} color={colors.goldBright} />
          <View style={{ flex: 1 }}>
            <T variant="title" style={s.logo}>HANEDAN</T>
            <T variant="label" style={s.logoSub}>ONLINE</T>
          </View>
          <TopIcon icon="bell-outline" label={`Bildirimler, ${unread} okunmamış`} badge={unread} onPress={() => router.push('/bildirimler')} testID="bell" badgeTestID="unread-count" />
          <TopIcon icon="email-outline" label="Sohbetler" badge={rt.dmUnread} onPress={() => router.push('/sohbetler')} />
          <TopIcon icon="cog-outline" label="Ayarlar ve oturumlar" onPress={() => router.push('/oturumlar')} />
        </View>

        <View style={s.heroBody}>
          <Pressable onPress={() => router.push('/profil')} accessibilityRole="button" accessibilityLabel="Profilim" style={s.avatarRing}>
            <Emblem index={profile.avatar} size={76} />
          </Pressable>
          <View style={{ flex: 1, gap: 4 }}>
            <T variant="title" style={s.name} numberOfLines={1} testID="home-username">
              {profile.username}
            </T>
            <T variant="caption" style={{ color: colors.textSecondary }} numberOfLines={1}>
              {profile.dynasty ? profile.dynasty.roleName : 'Vatandaş'} · No. {profile.citizenNo}
            </T>
            <Pressable onPress={() => router.push('/hanedan')} style={s.dynastyPill} accessibilityRole="button" testID="home-dynasty-card">
              <Icon name="crown-outline" size={16} color={colors.goldBright} />
              <T variant="body" style={s.pillText} numberOfLines={1}>
                {profile.dynasty ? profile.dynasty.name : 'Hanedan kur ya da katıl'}
              </T>
              <Icon name="chevron-right" size={16} color={colors.textMuted} />
            </Pressable>
          </View>
        </View>

        <View style={s.resources} testID="wealth-card">
          <Resource icon="cash-multiple" color={colors.goldBright} value={formatAkce(account.balance)} label="Servet" onPress={() => router.push('/(tabs)/ekonomi')} testID="home-balance" />
          <View style={s.vr} />
          <Resource icon="star-four-points" color="#F2C94C" value={String(profile.prestige)} label="Prestij" />
          <View style={s.vr} />
          <Resource icon="shield-half-full" color={colors.info} value={String(profile.reputation)} label="İtibar" />
        </View>
      </ImageBackground>

      <View style={s.body}>
        {/* Sezon ve evre geri sayımı */}
        <View style={s.row2} testID="season-card">
          <Panel style={{ flex: 1.6 }}>
            <View style={s.inline}>
              <Icon name="bank" size={30} color={colors.gold} />
              <View style={{ flex: 1 }}>
                <T variant="heading" style={{ fontSize: 16 }}>
                  Sezon {season.number} · {season.day}. Gün
                </T>
                <T variant="caption" style={{ color: colors.textSecondary }} numberOfLines={1}>
                  {season.phase.name} · finale {Math.max(0, Math.ceil((seasonEnd - now) / DAY))} gün
                </T>
              </View>
            </View>
            <View style={s.track}>
              {SEASON_PHASES.map((p) => {
                const len = p.toDay - p.fromDay + 1
                const filled = Math.min(Math.max(season.day - p.fromDay + 1, 0), len) / len
                return (
                  <View key={p.id} style={[s.segment, { flex: len }]}>
                    <View style={[s.fill, { width: `${filled * 100}%` }, p.id === season.phase.id && { backgroundColor: colors.goldBright }]} />
                  </View>
                )
              })}
            </View>
          </Panel>
          <Panel style={{ flex: 1, justifyContent: 'center' }}>
            <View style={s.inline}>
              <Icon name="clock-outline" size={24} color={colors.gold} />
              <View style={{ flex: 1 }}>
                <T variant="body" style={{ fontSize: 15, fontFamily: fonts.semibold, color: colors.goldBright }} numberOfLines={1} testID="season-remaining">
                  {formatRemaining(phaseEnd - now)}
                </T>
                <T variant="caption" numberOfLines={1}>Evre sonu</T>
              </View>
            </View>
          </Panel>
        </View>

        {/* Dünya gündemi öne çıkan */}
        <Pressable onPress={() => (headline ? router.push(`/haber/${headline.id}`) : router.push('/dunya'))} accessibilityRole="button" testID="home-feature">
          <ImageBackground source={HALL} style={s.feature} imageStyle={{ borderRadius: radius.md }} resizeMode="cover">
            <LinearGradient colors={['rgba(10,12,17,0.96)', 'rgba(10,12,17,0.75)', 'rgba(10,12,17,0.15)']} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={[StyleSheet.absoluteFill, { borderRadius: radius.md }]} />
            <View style={s.featureTag}>
              <Icon name="crown" size={14} color={colors.bg} />
              <T variant="label" style={{ color: colors.bg, fontFamily: fonts.bold }}>Dünya Gündemi</T>
            </View>
            <View style={{ gap: 6, maxWidth: '78%' }}>
              <T variant="title" style={{ fontSize: 20, lineHeight: 26 }} numberOfLines={3}>
                {headline ? headline.title : event ? event.title : 'Tarih henüz yazılmadı'}
              </T>
              <T variant="caption" style={{ color: colors.textSecondary }} numberOfLines={2}>
                {headline ? `${headline.outlet.name} · ${formatRelative(headline.publishedAt ?? headline.createdAt)}` : event ? `${event.body} · ${formatRelative(event.createdAt)}` : 'İlk hanedanı kuran, ilk partiyi açan, ilk haberi yazan sen ol.'}
              </T>
            </View>
          </ImageBackground>
        </Pressable>

        {/* Özet kartları */}
        <View style={s.row3}>
          <Summary title="Hanedan" icon="crown" onPress={() => router.push('/hanedan')} action={profile.dynasty ? 'Yönet' : 'Kur'}>
            {profile.dynasty ? (
              <>
                <Emblem index={profile.dynasty.emblem} size={46} />
                <T variant="heading" style={{ color: colors.goldBright, textAlign: 'center', fontSize: 14 }} numberOfLines={2}>
                  {profile.dynasty.name}
                </T>
              </>
            ) : (
              <>
                <Icon name="shield-plus-outline" size={40} color={colors.textMuted} />
                <T variant="caption" style={{ textAlign: 'center' }}>Henüz hanedanın yok</T>
              </>
            )}
          </Summary>
          <Summary title="Ekonomi" icon="chart-line" onPress={() => router.push('/(tabs)/ekonomi')} action="Rapor">
            <T variant="caption">Son işlemler</T>
            <NetFlow lines={data.recentTransactions} />
          </Summary>
          <Summary title="Dünya" icon="earth" onPress={() => router.push('/dunya')} action="Keşfet" testID="home-world-stats">
            <MiniBar label="Vatandaş" value={stats.citizens} />
            <MiniBar label="Çevrimiçi" value={stats.onlineNow ?? 0} />
            <MiniBar label="Hanedan" value={stats.dynasties} />
            <MiniBar label="Parti" value={stats.parties} />
          </Summary>
        </View>

        {/* Sıradaki görev */}
        {nextTask ? (
          <Pressable onPress={() => nextTask.route && router.push(nextTask.route as never)} style={s.mission} accessibilityRole="button" testID="home-next-task">
            <Icon name="target" size={34} color={colors.danger} />
            <View style={{ flex: 1, gap: 2 }}>
              <T variant="body" style={{ fontFamily: fonts.semibold, color: colors.goldBright }} numberOfLines={1}>
                Sıradaki adım: <T variant="body" style={{ fontFamily: fonts.semibold }}>{nextTask.title}</T>
              </T>
              <T variant="caption" numberOfLines={2}>{nextTask.text}</T>
            </View>
            {nextTask.route ? (
              <View style={s.missionBtn}>
                <T variant="label" style={{ color: colors.bg, fontFamily: fonts.bold }}>Git</T>
                <Icon name="chevron-right" size={16} color={colors.bg} />
              </View>
            ) : null}
          </Pressable>
        ) : null}

        {/* Yaklaşan gelişmeler */}
        <SectionHeader title="Yaklaşan Gelişmeler" action="Siyaset" onAction={() => router.push('/siyaset')} />
        <View style={{ gap: space.sm }} testID="home-upcoming">
          {upcoming.slice(0, 4).map((u) => {
            const days = Math.max(0, Math.ceil((u.at - now) / DAY))
            return (
              <Pressable key={u.key} onPress={u.onPress} style={s.upcoming} accessibilityRole="button">
                {u.image ? <ImageBackground source={u.image} style={StyleSheet.absoluteFill} imageStyle={{ borderRadius: radius.md, opacity: 0.55 }} resizeMode="cover" /> : null}
                <LinearGradient colors={[colors.surface, 'rgba(20,24,34,0.85)', 'rgba(20,24,34,0.2)']} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={[StyleSheet.absoluteFill, { borderRadius: radius.md }]} />
                <View style={[s.dayBadge, days <= 2 && { backgroundColor: colors.crimson }]}>
                  <T variant="number" style={{ fontSize: 15, color: '#fff' }}>{days}</T>
                </View>
                <T variant="caption" style={{ color: colors.gold, width: 28 }}>gün</T>
                <View style={{ flex: 1, gap: 2 }}>
                  <T variant="heading" style={{ fontSize: 14 }} numberOfLines={1}>{u.title}</T>
                  <T variant="caption" numberOfLines={1}>{u.text}</T>
                </View>
                <Icon name={u.icon} size={20} color={colors.goldBright} />
              </Pressable>
            )
          })}
        </View>

        <SectionHeader title="Görevler" />
        <Panel>
          {data.tasks.map((t, i) => (
            <View key={t.id}>
              {i > 0 ? <Divider /> : null}
              <TaskRow task={t} />
            </View>
          ))}
        </Panel>

        <SectionHeader title="Dünya gündemi" action="Tümü" onAction={() => router.push('/dunya')} />
        <Panel testID="agenda-card">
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
        </Panel>

        <SectionHeader title="Son haberler" action="Medya" onAction={() => router.push('/medya')} />
        <Panel testID="home-news">
          {data.latestNews.length ? (
            data.latestNews.map((a, i) => (
              <View key={a.id}>
                {i > 0 ? <Divider /> : null}
                <ArticleRow a={a} testID="home-article" />
              </View>
            ))
          ) : (
            <EmptyState icon="newspaper-variant-outline" title="Henüz haber yok" text="Haberleri oyuncuların kurduğu medya kuruluşları yazar. İlk gazeteyi sen kur." />
          )}
        </Panel>

        <SectionHeader title="Son işlemler" action="Tümü" onAction={() => router.push('/hesap-dokumu')} />
        <Panel>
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
        </Panel>

        <SectionHeader title="Bildirimler" action="Tümü" onAction={() => router.push('/bildirimler')} />
        <Panel>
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
        </Panel>
      </View>
    </Screen>
  )
}

function TopIcon({ icon, label, badge, onPress, testID, badgeTestID }: { icon: IconName; label: string; badge?: number; onPress: () => void; testID?: string; badgeTestID?: string }) {
  return (
    <Pressable onPress={onPress} style={s.topIcon} accessibilityRole="button" accessibilityLabel={label} testID={testID} hitSlop={4}>
      <Icon name={icon} size={24} color={colors.goldBright} />
      {badge ? (
        <View style={s.badge}>
          <T variant="caption" style={s.badgeText} testID={badgeTestID}>
            {badge > 9 ? '9+' : String(badge)}
          </T>
        </View>
      ) : null}
    </Pressable>
  )
}

function Resource({ icon, color, value, label, onPress, testID }: { icon: IconName; color: string; value: string; label: string; onPress?: () => void; testID?: string }) {
  const body = (
    <View style={{ alignItems: 'center', gap: 2 }}>
      <Icon name={icon} size={20} color={color} />
      <T variant="number" style={{ fontSize: 15, color: colors.text }} numberOfLines={1} testID={testID}>
        {value}
      </T>
      <T variant="caption" style={{ fontSize: 11 }}>{label}</T>
    </View>
  )
  return onPress ? (
    <Pressable onPress={onPress} style={{ flex: 1.4 }} accessibilityRole="button" accessibilityLabel={`${label} ${value}`}>
      {body}
    </Pressable>
  ) : (
    <View style={{ flex: 1 }}>{body}</View>
  )
}

function Panel({ children, style, testID }: { children: React.ReactNode; style?: object; testID?: string }) {
  return (
    <LinearGradient colors={['#1A1F2C', '#10131A']} style={[s.panel, style]} testID={testID}>
      {children}
    </LinearGradient>
  )
}

function Summary({ title, icon, children, onPress, action, testID }: { title: string; icon: IconName; children: React.ReactNode; onPress: () => void; action: string; testID?: string }) {
  return (
    <Pressable onPress={onPress} style={{ flex: 1 }} accessibilityRole="button" accessibilityLabel={title} testID={testID}>
      <Panel style={s.summary}>
        <View style={[s.inline, { gap: 4 }]}>
          <Icon name={icon} size={15} color={colors.gold} />
          <T variant="label" style={{ color: colors.text }} numberOfLines={1}>{title}</T>
        </View>
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 4, alignSelf: 'stretch' }}>{children}</View>
        <View style={s.summaryBtn}>
          <T variant="caption" style={{ color: colors.goldBright, fontFamily: fonts.semibold }}>{action}</T>
          <Icon name="chevron-right" size={14} color={colors.goldBright} />
        </View>
      </Panel>
    </Pressable>
  )
}

function NetFlow({ lines }: { lines: HomeDto['recentTransactions'] }) {
  if (!lines.length) return <T variant="caption" style={{ textAlign: 'center' }}>Henüz hareket yok</T>
  const net = lines.reduce((sum, l) => sum + BigInt(l.amount), 0n)
  const max = Math.max(...lines.map((l) => Math.abs(Number(l.amount))), 1)
  return (
    <>
      <T variant="number" style={{ fontSize: 15, color: net >= 0n ? colors.success : colors.danger }} numberOfLines={1}>
        {net >= 0n ? '+' : '−'}{formatAkce((net < 0n ? -net : net).toString())}
      </T>
      <View style={s.bars}>
        {lines.slice(0, 8).reverse().map((l) => {
          const v = Number(l.amount)
          return <View key={l.id} style={{ flex: 1, height: `${Math.max(12, (Math.abs(v) / max) * 100)}%`, backgroundColor: v >= 0 ? colors.success : colors.danger, borderRadius: 2, opacity: 0.85 }} />
        })}
      </View>
    </>
  )
}

function MiniBar({ label, value }: { label: string; value: number }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignSelf: 'stretch' }}>
      <T variant="caption" style={{ fontSize: 11 }} numberOfLines={1}>{label}</T>
      <T variant="caption" style={{ fontSize: 11, color: colors.text, fontFamily: fonts.semibold }}>{value}</T>
    </View>
  )
}

const s = StyleSheet.create({
  hero: { overflow: 'hidden', paddingTop: 54, paddingHorizontal: space.lg, paddingBottom: space.lg, gap: space.lg, minHeight: 360 },
  topBar: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  logo: { fontSize: 22, lineHeight: 24, color: colors.goldBright, letterSpacing: 1.5 },
  logoSub: { color: colors.text, letterSpacing: 5, fontSize: 11 },
  topIcon: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  badge: { position: 'absolute', top: 4, right: 3, minWidth: 18, height: 18, borderRadius: 9, backgroundColor: colors.crimson, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 3 },
  badgeText: { color: '#fff', fontSize: 10, fontFamily: fonts.bold, lineHeight: 13 },
  heroBody: { flexDirection: 'row', alignItems: 'center', gap: space.md, marginTop: 70 },
  avatarRing: { padding: 4, borderRadius: 999, borderWidth: 2, borderColor: colors.gold, backgroundColor: 'rgba(10,12,17,0.6)' },
  name: { fontSize: 22, color: colors.text },
  dynastyPill: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', maxWidth: '100%', paddingHorizontal: 10, paddingVertical: 8, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.borderStrong, backgroundColor: 'rgba(10,12,17,0.7)' },
  pillText: { fontFamily: fonts.medium, fontSize: 13, flexShrink: 1 },
  resources: { flexDirection: 'row', alignItems: 'center', paddingVertical: space.md, paddingHorizontal: space.sm, borderRadius: radius.md, borderWidth: 1, borderColor: colors.borderStrong, backgroundColor: 'rgba(10,12,17,0.78)' },
  vr: { width: 1, alignSelf: 'stretch', backgroundColor: colors.border },
  body: { paddingHorizontal: space.lg, paddingBottom: space.xxl, gap: space.md },
  row2: { flexDirection: 'row', gap: space.sm },
  row3: { flexDirection: 'row', gap: space.sm },
  inline: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  panel: { borderRadius: radius.md, borderWidth: 1, borderColor: colors.borderStrong, padding: space.md, gap: space.sm },
  track: { flexDirection: 'row', gap: 3, height: 5 },
  segment: { backgroundColor: 'rgba(255,255,255,0.08)', borderRadius: 3, overflow: 'hidden' },
  fill: { height: '100%', backgroundColor: colors.gold },
  feature: { minHeight: 170, padding: space.lg, justifyContent: 'flex-end', gap: space.md, borderRadius: radius.md, borderWidth: 1, borderColor: colors.borderStrong, overflow: 'hidden' },
  featureTag: { position: 'absolute', top: 0, left: 0, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 6, backgroundColor: colors.gold, borderBottomRightRadius: radius.md },
  summary: { minHeight: 176, padding: space.sm, alignItems: 'center' },
  summaryBtn: { flexDirection: 'row', alignItems: 'center', gap: 2, paddingHorizontal: 8, paddingVertical: 6, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.borderStrong, minHeight: 32 },
  bars: { flexDirection: 'row', alignItems: 'flex-end', gap: 2, height: 36, alignSelf: 'stretch' },
  mission: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, borderRadius: radius.md, borderWidth: 1, borderColor: colors.borderStrong, backgroundColor: colors.crimsonDim },
  missionBtn: { flexDirection: 'row', alignItems: 'center', gap: 2, paddingHorizontal: 12, paddingVertical: 10, borderRadius: radius.sm, backgroundColor: colors.gold },
  upcoming: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 60, paddingHorizontal: space.md, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, overflow: 'hidden' },
  dayBadge: { width: 32, height: 32, borderRadius: 16, backgroundColor: '#B07A2A', alignItems: 'center', justifyContent: 'center' },
})
