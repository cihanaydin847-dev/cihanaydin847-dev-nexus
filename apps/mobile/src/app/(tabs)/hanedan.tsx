import { router, useFocusEffect } from 'expo-router'
import { useCallback, useRef, useState } from 'react'
import { View } from 'react-native'
import { DYNASTY_ROLE_INFO, DYNASTY_ROLES, ROADMAP, formatAkce, type MyDynastyDto } from '@hanedan/shared'
import { ApplicationCard, DynastyHeader, InviteCard, NavRow, RoleBadge, roleName } from '@/components/Dynasty'
import { Roadmap } from '@/components/Roadmap'
import { Banner, Button, Card, Divider, ErrorState, Icon, Loading, Screen, SectionHeader, T } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { confirm } from '@/lib/confirm'
import { formatDateTime } from '@/lib/format'
import { useApi } from '@/lib/useApi'
import { useSession } from '@/lib/session'
import { colors, space } from '@/theme'

export default function DynastyHub() {
  const { data, error, loading, refreshing, reload } = useApi<MyDynastyDto>('/dynasties/mine')
  const { reload: reloadSession } = useSession()
  const [actionError, setActionError] = useState<string | null>(null)
  const [leaving, setLeaving] = useState(false)

  // Alt ekranlardan dönünce (kurma, kabul, ayrılma) güncel durumu getir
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

  const refreshAll = useCallback(() => {
    void reload()
    void reloadSession()
  }, [reload, reloadSession])

  if (loading && !data) return <Loading />
  if (error && !data) return <ErrorState message={error} onRetry={reload} />
  if (!data) return null
  const { dynasty, membership } = data

  async function leave() {
    if (!dynasty || !membership) return
    const alone = dynasty.memberCount === 1
    const ok = await confirm(
      alone ? 'Hanedanı dağıt' : 'Hanedandan ayrıl',
      alone
        ? `Hanedanın son üyesisin. Ayrılırsan ${dynasty.name} dağılır; kasadaki ${formatAkce(membership.treasury.balance)} hesabına aktarılır. Hanedan adı tarihte kalır ve yeniden kullanılamaz.`
        : `${dynasty.name} hanedanından ayrılacaksın. Sadakatin düşer ve 24 saat başka hanedana başvuramazsın.`,
      alone ? 'Dağıt' : 'Ayrıl',
    )
    if (!ok) return
    setLeaving(true)
    setActionError(null)
    try {
      await api.post(`/dynasties/${dynasty.id}/leave`)
      refreshAll()
    } catch (e) {
      setActionError(errorMessage(e))
    } finally {
      setLeaving(false)
    }
  }

  const can = (p: string) => !!membership?.permissions.includes(p as never)

  return (
    <Screen testID="dynasty-screen" refreshing={refreshing} onRefresh={refreshAll}>
      <T variant="title" style={{ paddingTop: space.sm }}>
        Hanedan
      </T>
      {actionError ? <Banner text={actionError} /> : null}

      {dynasty && membership ? (
        <>
          <Card gold testID="my-dynasty-card">
            <DynastyHeader d={dynasty} />
            <Divider />
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <View style={{ gap: 4 }}>
                <T variant="label">Görevin</T>
                <RoleBadge role={membership.role} />
              </View>
              <View style={{ gap: 4, alignItems: 'flex-end' }}>
                <T variant="label">Hanedan kasası</T>
                <T variant="number" style={{ color: colors.goldBright }} testID="treasury-balance">
                  {formatAkce(membership.treasury.balance)}
                </T>
              </View>
            </View>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
              <T variant="caption">Prestij {dynasty.prestige}</T>
              <T variant="caption">Reis: {dynasty.head?.username ?? '—'}</T>
            </View>
          </Card>

          <Card>
            <NavRow icon="forum-outline" title="Hanedan sohbeti" text="Yalnızca üyelerin gördüğü canlı sohbet" onPress={() => router.push(`/sohbet/dynasty:${dynasty.id}`)} testID="nav-dynasty-chat" />
            <Divider />
            <NavRow icon="account-group-outline" title="Üyeler ve hiyerarşi" text={`${dynasty.memberCount} üye · görev atama, çıkarma, reislik devri`} onPress={() => router.push('/hanedan-uyeler')} testID="nav-members" />
            <Divider />
            <NavRow icon="safe" title="Hanedan kasası" text="Bağış, üyelere ödeme, kasa dökümü" onPress={() => router.push('/hanedan-kasa')} testID="nav-treasury" />
            {can('INVITE') || can('MANAGE_APPLICATIONS') ? (
              <>
                <Divider />
                <NavRow
                  icon="email-plus-outline"
                  title="Davet ve başvurular"
                  text="Davet ve transfer teklifi gönder, başvuruları değerlendir"
                  badge={membership.pendingApplications}
                  onPress={() => router.push('/hanedan-uyelik')}
                  testID="nav-membership"
                />
              </>
            ) : null}
            <Divider />
            <NavRow icon="script-text-outline" title="İç yönetmelik ve ayarlar" text="Tanıtım, slogan, katılım biçimi, yönetmelik" onPress={() => router.push('/hanedan-ayarlar')} testID="nav-settings" />
            <Divider />
            <NavRow icon="book-open-page-variant-outline" title="Hanedan tarihi" text="Kuruluştan bugüne tüm olaylar" onPress={() => router.push(`/hanedan-tarih?id=${dynasty.id}`)} testID="nav-history" />
          </Card>

          <Card>
            <T variant="label">Yetkilerin ({roleName(membership.role)})</T>
            <T variant="caption" style={{ color: colors.textSecondary }}>
              {DYNASTY_ROLE_INFO[membership.role].text}
            </T>
            {membership.payoutAllowanceLeft !== null ? (
              <T variant="caption">Son 24 saatte kalan ödeme hakkın: {formatAkce(membership.payoutAllowanceLeft)}</T>
            ) : null}
          </Card>
        </>
      ) : (
        <Card gold testID="no-dynasty-card">
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
            <Icon name="shield-crown" size={30} color={colors.goldBright} />
            <View style={{ flex: 1, gap: 4 }}>
              <T variant="heading">Henüz bir hanedanın yok</T>
              <T variant="caption" style={{ color: colors.textSecondary }}>
                Mevcut bir hanedana katıl ya da {formatAkce(data.foundingFee)} kuruluş harcını ödeyerek kendi hanedanını kur.
              </T>
            </View>
          </View>
          {data.cooldownUntil ? <Banner tone="info" text={`Hanedandan ayrıldığın için ${formatDateTime(data.cooldownUntil)} tarihine kadar başvuru yapamazsın. Davetleri yine de kabul edebilirsin.`} /> : null}
          <Button title="Hanedan kur" icon="flag-plus-outline" onPress={() => router.push('/hanedan-kur')} testID="found-dynasty" />
          <Button title="Hanedanları keşfet" icon="compass-outline" variant="outline" onPress={() => router.push('/hanedanlar')} testID="browse-dynasties" />
        </Card>
      )}

      {data.invites.length ? (
        <>
          <SectionHeader title={dynasty ? 'Transfer teklifleri' : 'Davetler'} />
          {data.invites.map((inv) => (
            <InviteCard key={inv.id} inv={inv} onDone={refreshAll} />
          ))}
        </>
      ) : null}

      {data.applications.length ? (
        <>
          <SectionHeader title="Başvurularım" />
          {data.applications.map((a) => (
            <ApplicationCard key={a.id} app={a} mode="mine" onDone={reload} />
          ))}
        </>
      ) : null}

      {!dynasty ? (
        <>
          <SectionHeader title="Hanedan hiyerarşisi" />
          <Card>
            {DYNASTY_ROLES.map((r, i) => (
              <View key={r} style={{ flexDirection: 'row', alignItems: 'flex-start', gap: space.md, paddingVertical: 3 }}>
                <T variant="number" style={{ width: 22, fontSize: 14, color: colors.gold }}>
                  {String(i + 1)}
                </T>
                <View style={{ flex: 1 }}>
                  <T variant="body" style={{ fontSize: 14 }}>
                    {DYNASTY_ROLE_INFO[r].name}
                    {DYNASTY_ROLE_INFO[r].max > 1 && r !== 'MEMBER' ? ` (en fazla ${DYNASTY_ROLE_INFO[r].max})` : ''}
                  </T>
                  <T variant="caption">{DYNASTY_ROLE_INFO[r].text}</T>
                </View>
              </View>
            ))}
          </Card>
        </>
      ) : null}

      <SectionHeader title="Gelecek özellikler" />
      <Roadmap
        items={[
          { icon: 'handshake-outline', title: 'İttifaklar ve diplomasi', text: 'Anlaşmalar tarafların onayıyla yapılır ve kayda geçer.', phase: ROADMAP.diplomacy! },
          { icon: 'gavel', title: 'Hanedan kararları', text: 'Üyelerin oylamasıyla alınan kararlar.', phase: ROADMAP.diplomacy! },
        ]}
      />

      {dynasty && membership ? (
        <Button
          title={dynasty.memberCount === 1 ? 'Hanedanı dağıt' : 'Hanedandan ayrıl'}
          variant="danger"
          icon="exit-run"
          onPress={leave}
          loading={leaving}
          testID="leave-dynasty"
        />
      ) : null}
    </Screen>
  )
}
