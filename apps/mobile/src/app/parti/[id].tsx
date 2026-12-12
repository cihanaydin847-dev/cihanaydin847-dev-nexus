import { router, useLocalSearchParams } from 'expo-router'
import { useRef, useState } from 'react'
import { View } from 'react-native'
import { ELECTION_KIND_INFO, OFFICE_INFO, PARTY_JOIN_POLICY_INFO, PARTY_ROLE_INFO, formatAkce, type PartyDto } from '@hanedan/shared'
import { PartyChip, PlayerLink } from '@/components/Politics'
import { NavRow } from '@/components/Dynasty'
import { Badge, Banner, Button, Card, Divider, ErrorState, Field, Loading, Row, Screen, SectionHeader, T } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { confirm, newIdempotencyKey } from '@/lib/confirm'
import { formatDate, parseAmount } from '@/lib/format'
import { useApi, useRefreshOnFocus } from '@/lib/useApi'
import { useSession } from '@/lib/session'
import { space } from '@/theme'

export default function PartyScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const party = useApi<PartyDto>(`/politics/parties/${id}`)
  const { reload: reloadSession } = useSession()
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [amount, setAmount] = useState('')
  const donateKey = useRef(newIdempotencyKey())
  useRefreshOnFocus(party.reload, !!party.data)

  if (party.loading && !party.data) return <Loading />
  if (party.error && !party.data) return <ErrorState message={party.error} onRetry={party.reload} />
  const p = party.data!
  const v = p.viewer

  async function act(name: string, fn: () => Promise<PartyDto>, ok: string) {
    setBusy(name)
    setMsg(null)
    try {
      party.setData(await fn())
      setMsg({ ok: true, text: ok })
      void reloadSession()
    } catch (e) {
      setMsg({ ok: false, text: errorMessage(e) })
    } finally {
      setBusy(null)
    }
  }

  async function donate() {
    const n = parseAmount(amount)
    if (!n || n < 1) return setMsg({ ok: false, text: 'Geçerli bir tutar girin.' })
    if (!(await confirm('Bağış yap', `${p.name} kasasına ${formatAkce(n)} bağışlanacak; transfer vergisi ayrıca hesabından kesilir.`, 'Bağışla', false))) return
    await act('donate', () => api.post<PartyDto>(`/politics/parties/${id}/donate`, { amount: n, idempotencyKey: donateKey.current }), `${formatAkce(n)} bağışlandı.`)
    donateKey.current = newIdempotencyKey()
    setAmount('')
  }

  return (
    <Screen edges={['bottom']} testID="party-screen" refreshing={party.refreshing} onRefresh={() => void party.reload()}>
      <Card gold>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
          <PartyChip p={p} />
          <T variant="title" style={{ flex: 1 }} testID="party-title">
            {p.name}
          </T>
        </View>
        {p.ideology ? <T variant="caption">{p.ideology}</T> : null}
        <Divider />
        <Row label="Genel başkan" value={<PlayerLink p={p.chair} />} />
        <Row label="Üye" value={String(p.members)} testID="party-members" />
        <Row label="Meclisteki sandalye" value={String(p.seats)} testID="party-seats" />
        <Row label="Üyelik" value={PARTY_JOIN_POLICY_INFO[p.joinPolicy].name} />
        <Row label="Kuruluş" value={formatDate(p.createdAt)} />
        {p.treasury ? <Row label="Parti kasası" value={formatAkce(p.treasury.balance)} testID="party-treasury" /> : null}
      </Card>

      {msg ? <Banner tone={msg.ok ? 'success' : 'danger'} text={msg.text} testID={msg.ok ? 'party-ok' : 'party-action-error'} /> : null}

      <Card>
        {v.role ? (
          <>
            <Badge text={PARTY_ROLE_INFO[v.role]} />
            <NavRow icon="forum-outline" title="Parti sohbeti" text="Yalnızca üyeler görür" onPress={() => router.push(`/sohbet/party:${p.id}`)} testID="party-chat" />
            {v.canManage ? (
              <>
                <Divider />
                <NavRow icon="cog-outline" title="Partiyi yönet" text="Başvurular, görevler, kasa, program" badge={p.applications?.length || undefined} onPress={() => router.push(`/parti-yonet/${p.id}`)} testID="manage-party" />
              </>
            ) : null}
            {!v.isChair ? (
              <Button
                title="Partiden ayrıl"
                variant="ghost"
                onPress={async () => {
                  if (await confirm('Partiden ayrıl', 'Açık adaylık dönemindeki parti listesi adaylığın düşer.', 'Ayrıl')) await act('leave', () => api.post<PartyDto>(`/politics/parties/${id}/leave`), 'Partiden ayrıldın.')
                }}
                loading={busy === 'leave'}
                testID="party-leave"
              />
            ) : (
              <T variant="caption">Genel başkan partiden ayrılmadan önce görevi devretmelidir.</T>
            )}
          </>
        ) : v.pending ? (
          <>
            <T variant="caption">Üyelik başvurun genel başkan ya da yönetim kurulunca inceleniyor.</T>
            <Button title="Başvuruyu geri çek" variant="ghost" onPress={() => act('leave', () => api.post<PartyDto>(`/politics/parties/${id}/leave`), 'Başvuru geri çekildi.')} loading={busy === 'leave'} testID="party-cancel" />
          </>
        ) : v.memberElsewhere ? (
          <T variant="caption">Başka bir partinin üyesisin ya da başvurun var. Aynı anda tek partide olunabilir.</T>
        ) : v.blockedByOffice ? (
          <T variant="caption">Merkez Bankası Başkanı görevdeyken partiye üye olamaz.</T>
        ) : (
          <Button
            title={p.joinPolicy === 'OPEN' ? 'Partiye katıl' : 'Üyelik başvurusu yap'}
            onPress={() => act('join', () => api.post<PartyDto>(`/politics/parties/${id}/join`), p.joinPolicy === 'OPEN' ? 'Partiye katıldın.' : 'Başvurun gönderildi.')}
            loading={busy === 'join'}
            testID="party-join"
          />
        )}
      </Card>

      <SectionHeader title="Parti kasasına bağış" />
      <Card>
        <Field label="Tutar (ak)" value={amount} onChangeText={(t) => setAmount(t.replace(/[^\d.]/g, ''))} keyboardType="number-pad" hint="Bağış her vatandaşa açıktır; transfer vergisi bağışçıdan alınır. Kasayı genel başkan üyelere ödeme için kullanır." testID="party-donate-amount" />
        <Button title="Bağış yap" variant="outline" onPress={donate} loading={busy === 'donate'} testID="party-donate" />
      </Card>

      {p.candidacies.length ? (
        <>
          <SectionHeader title="Bu sezonki adaylar" />
          <Card testID="party-candidacies">
            {p.candidacies.map((c) => (
              <Row key={`${c.electionId}-${c.player.id}`} label={`${c.listRank ? `${c.listRank}. ` : ''}${c.player.username}`} value={ELECTION_KIND_INFO[c.kind].name} />
            ))}
          </Card>
        </>
      ) : null}

      <SectionHeader title="Program" />
      <Card>
        <T variant="body" testID="party-program-text">
          {p.program || 'Program henüz yazılmadı.'}
        </T>
      </Card>
      <SectionHeader title="Tüzük" />
      <Card>
        <T variant="body">{p.charter || 'Tüzük henüz yazılmadı.'}</T>
      </Card>

      <SectionHeader title={`Üyeler (${p.roster.length})`} />
      <Card testID="party-roster">
        {p.roster.map((m, i) => (
          <View key={m.player.id}>
            {i > 0 ? <Divider /> : null}
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: 6 }}>
              <View style={{ flex: 1, gap: 2 }}>
                <PlayerLink p={m.player} />
                {m.offices.length ? <T variant="caption">{m.offices.map((o) => OFFICE_INFO[o].name).join(', ')}</T> : null}
              </View>
              <Badge text={PARTY_ROLE_INFO[m.role]} tone={m.role === 'MEMBER' ? 'muted' : 'gold'} />
            </View>
          </View>
        ))}
      </Card>
    </Screen>
  )
}
