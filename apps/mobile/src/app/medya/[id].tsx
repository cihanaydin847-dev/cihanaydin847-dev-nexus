import { router, useLocalSearchParams, useNavigation } from 'expo-router'
import { useEffect, useRef, useState } from 'react'
import { Pressable, View } from 'react-native'
import { AD_MAX_DAYS, MEDIA_ROLE_INFO, MEDIA_TYPE_INFO, SUBSCRIPTION_DAYS, formatAkce, type ArticleBriefDto, type MyCompaniesDto, type OutletDto } from '@hanedan/shared'
import { ArticleRow, MediaTypeIcon } from '@/components/MediaSports'
import { Choice, NavRow } from '@/components/Dynasty'
import { Badge, Banner, Button, Card, Divider, EmptyState, ErrorState, Field, Loading, Row, Screen, SectionHeader, T } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { confirm, newIdempotencyKey } from '@/lib/confirm'
import { formatRelative, parseAmount } from '@/lib/format'
import { useApi, useRefreshOnFocus } from '@/lib/useApi'
import { useSession } from '@/lib/session'
import { colors, space } from '@/theme'

export default function OutletScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const nav = useNavigation()
  const { profile } = useSession()
  const o = useApi<OutletDto>(`/media/outlets/${id}`)
  const articles = useApi<ArticleBriefDto[]>(`/media/outlets/${id}/articles`)
  const pending = useApi<ArticleBriefDto[]>(o.data?.viewer.canPublish ? `/media/outlets/${id}/articles?status=SUBMITTED` : null)
  const [busy, setBusy] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const reload = () => Promise.all([o.reload(), articles.reload(), pending.reload()])
  useRefreshOnFocus(reload, !!o.data)
  useEffect(() => {
    if (o.data) nav.setOptions({ title: o.data.name })
  }, [o.data, nav])

  if (o.loading && !o.data) return <Loading />
  if (o.error && !o.data) return <ErrorState message={o.error} onRetry={o.reload} />
  const d = o.data!
  const v = d.viewer
  const price = BigInt(d.subscriptionPrice)

  async function act(name: string, fn: () => Promise<OutletDto | unknown>, ok?: string) {
    setBusy(name)
    setMsg(null)
    try {
      const r = await fn()
      if (r && typeof r === 'object' && 'viewer' in r) o.setData(r as OutletDto)
      else await o.reload()
      if (ok) setMsg({ ok: true, text: ok })
    } catch (e) {
      setMsg({ ok: false, text: errorMessage(e) })
    } finally {
      setBusy(null)
    }
  }

  async function subscribe() {
    if (price > 0n && !(await confirm('Abone ol', `${d.name} için ${SUBSCRIPTION_DAYS} günlük abonelik ${formatAkce(price)} (+ aktarım vergisi). Abonelik kendiliğinden yenilenmez.`, 'Öde', false))) return
    await act('sub', () => api.post<OutletDto>(`/media/outlets/${id}/subscribe`, { idempotencyKey: newIdempotencyKey() }), price > 0n ? 'Abonelik başladı.' : 'Takip ediyorsun.')
  }

  return (
    <Screen edges={['bottom']} testID="outlet-screen" refreshing={o.refreshing} onRefresh={() => void reload()}>
      <Card gold>
        <View style={{ flexDirection: 'row', gap: space.md, alignItems: 'center' }}>
          <MediaTypeIcon type={d.type} size={52} />
          <View style={{ flex: 1, gap: 2 }}>
            <T variant="title" numberOfLines={2} testID="outlet-title">
              {d.name}
            </T>
            <Pressable onPress={() => router.push(`/oyuncu/${d.owner.id}`)} accessibilityRole="link">
              <T variant="caption">
                {MEDIA_TYPE_INFO[d.type].name} · sahibi <T variant="caption" style={{ color: colors.gold }}>{d.owner.username}</T>
              </T>
            </Pressable>
          </View>
          {v.role ? <Badge text={v.role === 'OWNER' ? 'Sahibi' : MEDIA_ROLE_INFO[v.role]} /> : null}
        </View>
        {d.description ? <T variant="body">{d.description}</T> : null}
        <Divider />
        <Row label="İtibar" value={String(d.reputation)} testID="outlet-reputation" />
        <Row label="Abone / takipçi" value={String(d.subscribers)} testID="outlet-subscribers" />
        <Row label="Yayımlanan haber" value={String(d.articles)} />
        <Row label="Son 30 gün okunma" value={String(d.reads30d)} />
        <Row label="Etki puanı" value={String(d.influence)} />
        <Row label="Abonelik" value={price > 0n ? `${formatAkce(price)} / ${SUBSCRIPTION_DAYS} gün` : 'Ücretsiz (takip)'} />
        {d.treasury ? <Row label="Kasa" value={formatAkce(d.treasury.balance)} testID="outlet-treasury" /> : null}
      </Card>

      {msg ? <Banner tone={msg.ok ? 'success' : 'danger'} text={msg.text} testID={msg.ok ? 'outlet-ok' : 'outlet-error'} /> : null}

      {v.invited ? (
        <Card testID="staff-invite">
          <T variant="heading">Kadro daveti: {MEDIA_ROLE_INFO[v.invited]}</T>
          <T variant="caption">Kabul edersen bu kuruluş adına haber yazabilirsin{v.invited === 'EDITOR' ? ' ve başkalarının haberlerini yayımlayabilirsin' : ''}. Kadro görevi kendiliğinden maaşlı değildir; sahip kasadan ödeme yapabilir.</T>
          <View style={{ flexDirection: 'row', gap: space.sm }}>
            <Button title="Kabul et" onPress={() => act('acc', () => api.post<OutletDto>(`/media/outlets/${id}/invite/accept`), 'Kadroya katıldın.')} loading={busy === 'acc'} testID="invite-accept" style={{ flex: 1 }} />
            <Button title="Reddet" variant="outline" onPress={() => act('dec', () => api.post<OutletDto>(`/media/outlets/${id}/invite/decline`))} loading={busy === 'dec'} testID="invite-decline" style={{ flex: 1 }} />
          </View>
        </Card>
      ) : null}

      {!v.isOwner ? (
        v.subscribed ? (
          <Card>
            <T variant="caption" testID="subscribed-note">
              {v.subscriptionEndsAt ? `Abonesin · bitiş ${new Date(v.subscriptionEndsAt).toLocaleDateString('tr-TR')}` : 'Takip ediyorsun; yeni haberlerde bildirim alırsın.'}
            </T>
            {price > 0n ? <Button title={`Aboneliği ${SUBSCRIPTION_DAYS} gün uzat`} variant="outline" onPress={subscribe} loading={busy === 'sub'} testID="subscribe" /> : null}
            <Button title={v.subscriptionEndsAt ? 'Aboneliği bırak (iade yok)' : 'Takibi bırak'} variant="ghost" onPress={() => act('unsub', () => api.del<OutletDto>(`/media/outlets/${id}/subscribe`))} loading={busy === 'unsub'} testID="unsubscribe" />
          </Card>
        ) : (
          <Button title={price > 0n ? `Abone ol (${formatAkce(price)} / ${SUBSCRIPTION_DAYS} gün)` : 'Takip et'} icon="bell-plus-outline" onPress={subscribe} loading={busy === 'sub'} testID="subscribe" />
        )
      ) : null}

      {v.canWrite || v.isOwner ? (
        <Card>
          {v.canWrite ? <NavRow icon="pencil-outline" title="Haber yaz" text={v.canPublish ? 'Taslak oluştur, doğrudan yayımla' : 'Taslak oluştur, editör onayına gönder'} onPress={() => router.push({ pathname: '/haber-yaz', params: { outletId: id } })} testID="write-article" /> : null}
          {v.isOwner ? (
            <>
              <Divider />
              <NavRow icon="cog-outline" title="Kuruluşu yönet" text="Kadro, abonelik ve reklam ücreti, kasa" onPress={() => router.push(`/medya-yonet/${id}`)} testID="manage-outlet" />
            </>
          ) : null}
        </Card>
      ) : null}

      {v.canPublish ? (
        <>
          <SectionHeader title={`Onay bekleyen haberler (${d.pendingCount ?? 0})`} />
          <Card testID="pending-articles">
            {pending.data?.length ? (
              pending.data.map((a, n) => (
                <View key={a.id}>
                  {n > 0 ? <Divider /> : null}
                  <ArticleRow a={a} showStatus testID="pending-article" />
                </View>
              ))
            ) : (
              <T variant="caption">Onay bekleyen haber yok.</T>
            )}
          </Card>
        </>
      ) : null}

      {d.headline ? (
        <>
          <SectionHeader title="Manşet" />
          <Card gold testID="outlet-headline">
            <ArticleRow a={d.headline} />
          </Card>
        </>
      ) : null}

      <SectionHeader title="Reklamlar" />
      <Card testID="outlet-ads">
        {d.ads.length ? (
          d.ads.map((a, n) => (
            <View key={a.id}>
              {n > 0 ? <Divider /> : null}
              <T variant="body">“{a.text}”</T>
              <T variant="caption">
                {a.buyer.name} · {formatRelative(a.endsAt)} sona erer
              </T>
            </View>
          ))
        ) : (
          <T variant="caption">Yayında reklam yok.</T>
        )}
        {BigInt(d.adPricePerDay) > 0n ? <AdForm outlet={d} onDone={(x) => o.setData(x)} /> : <T variant="caption">Bu kuruluş şu anda reklam kabul etmiyor.</T>}
      </Card>

      <SectionHeader title="Haberler" />
      <Card testID="outlet-articles">
        {articles.data?.length ? (
          articles.data.map((a, n) => (
            <View key={a.id}>
              {n > 0 ? <Divider /> : null}
              <ArticleRow a={a} />
            </View>
          ))
        ) : articles.loading ? (
          <Loading />
        ) : (
          <EmptyState icon="newspaper-variant-outline" title="Henüz haber yayımlanmadı" />
        )}
      </Card>

      <SectionHeader title="Kadro" />
      <Card testID="outlet-staff">
        <Row label={d.owner.username} value="Sahibi" />
        {d.staff.map((s) => (
          <Row key={s.player.id} label={s.player.username} value={`${MEDIA_ROLE_INFO[s.role]}${s.status === 'INVITED' ? ' (davet bekliyor)' : ` · ${s.articles} haber`}`} />
        ))}
        {!d.staff.length ? <T variant="caption">Sahibi dışında kadro yok.</T> : null}
        {v.role && v.role !== 'OWNER' ? (
          <Button
            title="Kadrodan ayrıl"
            variant="ghost"
            onPress={async () => {
              if (!(await confirm('Kadrodan ayrıl', `${d.name} kadrosundan ayrılacaksın. Onay bekleyen haberlerin taslağa döner.`, 'Ayrıl'))) return
              if (profile) await act('leave', () => api.del(`/media/outlets/${id}/staff/${profile.id}`), 'Kadrodan ayrıldın.')
            }}
            loading={busy === 'leave'}
            testID="leave-outlet"
          />
        ) : null}
      </Card>
    </Screen>
  )
}

function AdForm({ outlet, onDone }: { outlet: OutletDto; onDone: (o: OutletDto) => void }) {
  const companies = useApi<MyCompaniesDto>('/companies/mine')
  const [text, setText] = useState('')
  const [days, setDays] = useState('1')
  const [as, setAs] = useState<string>('ME')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const key = useRef(newIdempotencyKey())
  const n = parseAmount(days) ?? 0
  const total = BigInt(outlet.adPricePerDay) * BigInt(Math.max(0, n))
  async function submit() {
    if (!(await confirm('Reklam ver', `${n} günlük reklam ${formatAkce(total)} (+ aktarım vergisi). Ödeme kuruluş kasasına gider.`, 'Öde', false))) return
    setBusy(true)
    setMsg(null)
    try {
      const r = await api.post<OutletDto>(`/media/outlets/${outlet.id}/ads`, { text, days: n, ...(as !== 'ME' ? { asCompanyId: as } : {}), idempotencyKey: key.current })
      key.current = newIdempotencyKey()
      setText('')
      setMsg({ ok: true, text: 'Reklam yayında.' })
      onDone(r)
    } catch (e) {
      setMsg({ ok: false, text: errorMessage(e) })
    } finally {
      setBusy(false)
    }
  }
  const managed = companies.data?.managed ?? []
  return (
    <View style={{ gap: space.sm, marginTop: space.sm }} testID="ad-form">
      <Divider />
      <T variant="label">Reklam ver · günlük {formatAkce(outlet.adPricePerDay)}</T>
      {managed.length ? <Choice options={[{ value: 'ME', label: 'Kendi adıma' }, ...managed.map((c) => ({ value: c.id, label: c.name }))]} value={as} onChange={setAs} testIDPrefix="ad-as" /> : null}
      <Field label="Reklam metni" value={text} onChangeText={setText} maxLength={140} testID="ad-text" />
      <Field label={`Gün (1–${AD_MAX_DAYS})`} value={days} onChangeText={(x) => setDays(x.replace(/\D/g, ''))} keyboardType="number-pad" testID="ad-days" />
      <Row label="Tutar" value={formatAkce(total)} />
      {msg ? <Banner tone={msg.ok ? 'success' : 'danger'} text={msg.text} testID={msg.ok ? 'ad-ok' : 'ad-error'} /> : null}
      <Button title="Reklamı yayınla" variant="outline" onPress={submit} loading={busy} disabled={!text.trim() || n < 1} testID="ad-submit" />
    </View>
  )
}
