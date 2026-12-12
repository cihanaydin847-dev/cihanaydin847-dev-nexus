import { router, useLocalSearchParams, useNavigation } from 'expo-router'
import { useEffect, useRef, useState } from 'react'
import { View } from 'react-native'
import { SPONSOR_MAX_DAYS, SPONSOR_MIN, SPORTS_ROLE_INFO, SPORT_INFO, formatAkce, type ClubDto, type MyCompaniesDto } from '@hanedan/shared'
import { MatchRow, SportIcon } from '@/components/MediaSports'
import { Choice, NavRow } from '@/components/Dynasty'
import { Badge, Banner, Button, Card, Divider, ErrorState, Field, Icon, Loading, Row, Screen, SectionHeader, T } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { confirm, newIdempotencyKey } from '@/lib/confirm'
import { formatRelative, parseAmount } from '@/lib/format'
import { useApi, useRefreshOnFocus } from '@/lib/useApi'
import { useSession } from '@/lib/session'
import { colors, space } from '@/theme'

export default function ClubScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const nav = useNavigation()
  const { profile } = useSession()
  const c = useApi<ClubDto>(`/sports/clubs/${id}`)
  const [busy, setBusy] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  useRefreshOnFocus(c.reload, !!c.data)
  useEffect(() => {
    if (c.data) nav.setOptions({ title: c.data.name })
  }, [c.data, nav])

  if (c.loading && !c.data) return <Loading />
  if (c.error && !c.data) return <ErrorState message={c.error} onRetry={c.reload} />
  const d = c.data!
  const v = d.viewer

  async function act(name: string, fn: () => Promise<unknown>, ok?: string) {
    setBusy(name)
    setMsg(null)
    try {
      const r = await fn()
      if (r && typeof r === 'object' && 'viewer' in r) c.setData(r as ClubDto)
      else await c.reload()
      if (ok) setMsg({ ok: true, text: ok })
    } catch (e) {
      setMsg({ ok: false, text: errorMessage(e) })
    } finally {
      setBusy(null)
    }
  }
  const me = d.squad.find((a) => a.player.id === profile?.id)

  return (
    <Screen edges={['bottom']} testID="club-screen" refreshing={c.refreshing} onRefresh={() => void c.reload()}>
      <Card gold>
        <View style={{ flexDirection: 'row', gap: space.md, alignItems: 'center' }}>
          <SportIcon sport={d.sport} size={52} />
          <View style={{ flex: 1, gap: 2 }}>
            <T variant="title" numberOfLines={2} testID="club-title">
              {d.name}
            </T>
            <T variant="caption">
              {SPORT_INFO[d.sport].name} · başkan {d.president?.username ?? '—'}
            </T>
          </View>
          {v.role ? <Badge text={SPORTS_ROLE_INFO[v.role]} /> : null}
        </View>
        {d.description ? <T variant="body">{d.description}</T> : null}
        <Divider />
        <Row label="Takım gücü" value={String(d.strength)} testID="club-strength" />
        <Row label="Kadro" value={`${d.athletes} / ${d.squadTarget}`} testID="club-squad-count" />
        <Row label="Taraftar" value={String(d.fans)} testID="club-fans" />
        <Row label="Prestij" value={String(d.prestige)} />
        <Row label="Şampiyonluk" value={String(d.championships)} />
        {d.league ? <Row label="Lig" value={d.league.position ? `${d.league.position}. sıra · ${d.league.points} puan` : 'Kayıtlı · maç yok'} /> : <Row label="Lig" value="Bu sezon kayıtlı değil" />}
        {d.budget ? <Row label="Bütçe" value={formatAkce(d.budget.balance)} testID="club-budget-balance" /> : null}
        <T variant="caption">Güç = en iyi {d.squadTarget} sporcunun form ortalaması (boş pozisyon 0) + taraftar katkısı (en fazla 10) + prestij katkısı (en fazla 10).</T>
      </Card>

      {msg ? <Banner tone={msg.ok ? 'success' : 'danger'} text={msg.text} testID={msg.ok ? 'club-ok' : 'club-action-error'} /> : null}

      {v.invitedToBoard ? (
        <Card testID="board-invite">
          <T variant="heading">Yönetim kurulu daveti</T>
          <View style={{ flexDirection: 'row', gap: space.sm }}>
            <Button title="Kabul et" style={{ flex: 1 }} onPress={() => act('bacc', () => api.post<ClubDto>(`/sports/clubs/${id}/board/accept`), 'Yönetim kuruluna katıldın.')} loading={busy === 'bacc'} testID="board-accept" />
            <Button title="Reddet" variant="outline" style={{ flex: 1 }} onPress={() => act('bdec', () => api.post<ClubDto>(`/sports/clubs/${id}/board/decline`))} loading={busy === 'bdec'} testID="board-decline" />
          </View>
        </Card>
      ) : null}

      <Card>
        {v.isFan ? (
          <Button title="Taraftarlığı bırak" variant="ghost" onPress={() => act('unfan', () => api.del<ClubDto>(`/sports/clubs/${id}/fan`))} loading={busy === 'unfan'} testID="club-unfan" />
        ) : (
          <Button
            title="Taraftar ol"
            icon="heart-outline"
            variant="outline"
            onPress={async () => {
              if (v.fanOfOtherClub && !(await confirm('Taraf değiştir', `${SPORT_INFO[d.sport].name} dalında ${v.fanOfOtherClub.name} taraftarısın. Her dalda tek kulüp tutulabilir; taraf değiştirilsin mi?`, 'Değiştir', false))) return
              await act('fan', () => api.post<ClubDto>(`/sports/clubs/${id}/fan`), 'Artık taraftarsın.')
            }}
            loading={busy === 'fan'}
            testID="club-fan"
          />
        )}
        {v.canManage ? (
          <>
            <Divider />
            <NavRow icon="cog-outline" title="Kulübü yönet" text="Transfer teklifi, yönetim kurulu, bütçe, lig kaydı" onPress={() => router.push(`/kulup-yonet/${id}`)} testID="manage-club" />
          </>
        ) : null}
        {d.league ? (
          <>
            <Divider />
            <NavRow icon="trophy-outline" title={d.league.name} text="Puan tablosu ve maçlar" onPress={() => router.push(`/lig/${d.league!.id}`)} testID="club-league" />
          </>
        ) : null}
      </Card>

      {me ? (
        <Card testID="my-athlete">
          <T variant="heading">Sporcu kartın · form {me.form}</T>
          {me.contractEndsAt ? <T variant="caption">Sözleşme bitişi {new Date(me.contractEndsAt).toLocaleDateString('tr-TR')}</T> : null}
          <Button
            title="Antrenman yap"
            variant="outline"
            icon="dumbbell"
            disabled={!!me.canTrainAt && new Date(me.canTrainAt).getTime() > Date.now()}
            onPress={() => act('train', () => api.post('/sports/train'), 'Antrenman tamam.')}
            loading={busy === 'train'}
            testID="club-train"
          />
          {me.canTrainAt && new Date(me.canTrainAt).getTime() > Date.now() ? <T variant="caption">Sonraki antrenman {formatRelative(me.canTrainAt)}</T> : null}
        </Card>
      ) : null}

      <SectionHeader title={`Kadro (${d.athletes}/${d.squadTarget})`} />
      <Card testID="club-squad">
        {d.squad.map((a, i) => (
          <View key={a.player.id}>
            {i > 0 ? <Divider /> : null}
            <Row label={`${i < d.squadTarget ? '' : '(yedek) '}${a.player.username}`} value={`form ${a.form}`} testID="squad-athlete" />
          </View>
        ))}
        {Array.from({ length: d.emptySlots }).map((_, i) => (
          <View key={`empty-${i}`} style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: 6 }} testID="squad-empty">
            <Icon name="account-question-outline" color={colors.textMuted} size={18} />
            <T variant="caption">Boş pozisyon — oyuncu yok</T>
          </View>
        ))}
        {d.emptySlots ? <T variant="caption">Boş pozisyonlar sahte sporcuyla doldurulmaz; takım gücünü düşürür. Kadrosu boş kulüp maçlarını hükmen kaybeder.</T> : null}
        {v.role === 'ATHLETE' && profile ? (
          <Button
            title="Kulüpten ayrıl (sözleşmeyi bitir)"
            variant="ghost"
            onPress={async () => {
              if (await confirm('Kulüpten ayrıl', 'Sözleşmen tazminatsız sona erecek.', 'Ayrıl')) await act('leave', () => api.del(`/sports/clubs/${id}/members/${profile.id}`), 'Kulüpten ayrıldın.')
            }}
            loading={busy === 'leave'}
            testID="athlete-leave"
          />
        ) : null}
      </Card>

      <SectionHeader title="Yönetim" />
      <Card testID="club-board">
        <Row label={d.president?.username ?? '—'} value="Başkan" />
        {d.board.map((b) => (
          <Row key={b.player.id} label={b.player.username} value={b.status === 'INVITED' ? 'Davet bekliyor' : 'Yönetim kurulu'} />
        ))}
        {!d.board.length ? <T variant="caption">Yönetim kurulunda üye yok.</T> : null}
      </Card>

      <SectionHeader title="Sponsorlar" />
      <Card testID="club-sponsors">
        {d.sponsors.length ? (
          d.sponsors.map((s) => (
            <Row key={s.id} label={`“${s.label}” · ${s.company.name}`} value={`${formatAkce(s.amount)} · ${formatRelative(s.endsAt)}`} />
          ))
        ) : (
          <T variant="caption">Aktif sponsor yok.</T>
        )}
        <SponsorForm clubId={id} onDone={(x) => c.setData(x)} />
      </Card>

      <SectionHeader title="Son maçlar" />
      <Card testID="club-matches">
        {d.recentMatches.length ? d.recentMatches.map((m) => <MatchRow key={m.id} m={m} />) : <T variant="caption">Henüz maç oynanmadı.</T>}
      </Card>
    </Screen>
  )
}

function SponsorForm({ clubId, onDone }: { clubId: string; onDone: (c: ClubDto) => void }) {
  const companies = useApi<MyCompaniesDto>('/companies/mine')
  const managed = companies.data?.managed ?? []
  const [open, setOpen] = useState(false)
  const [company, setCompany] = useState<string>('')
  const [amount, setAmount] = useState(String(SPONSOR_MIN))
  const [days, setDays] = useState('7')
  const [label, setLabel] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const key = useRef(newIdempotencyKey())
  if (!managed.length) return <T variant="caption">Yöneticisi olduğun bir şirket bu kulübe sponsor olabilir.</T>
  if (!open) return <Button title="Şirketinle sponsor ol" variant="outline" onPress={() => { setOpen(true); setCompany(managed[0]!.id) }} testID="sponsor-open" />
  async function submit() {
    const a = parseAmount(amount) ?? 0
    if (!(await confirm('Sponsorluk', `Şirket kasasından ${formatAkce(a)} (+ aktarım vergisi) kulüp bütçesine aktarılacak.`, 'Öde', false))) return
    setBusy(true)
    setMsg(null)
    try {
      const r = await api.post<ClubDto>(`/sports/clubs/${clubId}/sponsor`, { companyId: company, amount: a, days: Number(days || 0), label, idempotencyKey: key.current })
      key.current = newIdempotencyKey()
      setOpen(false)
      onDone(r)
    } catch (e) {
      setMsg({ ok: false, text: errorMessage(e) })
    } finally {
      setBusy(false)
    }
  }
  return (
    <View style={{ gap: space.sm }} testID="sponsor-form">
      <Divider />
      <Choice options={managed.map((m) => ({ value: m.id, label: m.name }))} value={company} onChange={setCompany} testIDPrefix="sponsor-company" />
      <Field label={`Tutar (ak, en az ${SPONSOR_MIN})`} value={amount} onChangeText={(x) => setAmount(x.replace(/\D/g, ''))} keyboardType="number-pad" testID="sponsor-amount" />
      <Field label={`Süre (gün, en fazla ${SPONSOR_MAX_DAYS})`} value={days} onChangeText={(x) => setDays(x.replace(/\D/g, ''))} keyboardType="number-pad" testID="sponsor-days" />
      <Field label="Sponsor yazısı" value={label} onChangeText={setLabel} maxLength={40} testID="sponsor-label" />
      {msg ? <Banner tone={msg.ok ? 'success' : 'danger'} text={msg.text} /> : null}
      <Button title="Sponsorluğu başlat" onPress={submit} loading={busy} disabled={label.trim().length < 3} testID="sponsor-submit" />
    </View>
  )
}
