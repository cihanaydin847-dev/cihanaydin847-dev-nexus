import { useLocalSearchParams } from 'expo-router'
import { useEffect, useRef, useState } from 'react'
import { View } from 'react-native'
import { PARTY_JOIN_POLICIES, PARTY_JOIN_POLICY_INFO, PARTY_MAX_BOARD, PARTY_ROLE_INFO, formatAkce, type PartyDto, type PartyJoinPolicy } from '@hanedan/shared'
import { PlayerLink } from '@/components/Politics'
import { Choice } from '@/components/Dynasty'
import { Badge, Banner, Button, Card, Divider, ErrorState, Field, Loading, Row, Screen, SectionHeader, T } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { confirm, newIdempotencyKey } from '@/lib/confirm'
import { parseAmount } from '@/lib/format'
import { useApi } from '@/lib/useApi'
import { space } from '@/theme'

export default function ManageParty() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const party = useApi<PartyDto>(`/politics/parties/${id}`)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [program, setProgram] = useState('')
  const [charter, setCharter] = useState('')
  const [ideology, setIdeology] = useState('')
  const [policy, setPolicy] = useState<PartyJoinPolicy>('OPEN')
  const [payTo, setPayTo] = useState('')
  const [payAmount, setPayAmount] = useState('')
  const [payNote, setPayNote] = useState('')
  const payKey = useRef(newIdempotencyKey())

  useEffect(() => {
    if (!party.data) return
    setProgram(party.data.program)
    setCharter(party.data.charter)
    setIdeology(party.data.ideology)
    setPolicy(party.data.joinPolicy)
  }, [party.data?.id])

  if (party.loading && !party.data) return <Loading />
  if (party.error && !party.data) return <ErrorState message={party.error} onRetry={party.reload} />
  const p = party.data!
  if (!p.viewer.canManage) return <ErrorState message="Bu partiyi yönetme yetkin yok." onRetry={party.reload} />
  const chair = p.viewer.isChair
  const boardCount = p.roster.filter((m) => m.role === 'BOARD').length

  async function run(name: string, fn: () => Promise<PartyDto>, ok: string) {
    setBusy(name)
    setMsg(null)
    try {
      party.setData(await fn())
      setMsg({ ok: true, text: ok })
    } catch (e) {
      setMsg({ ok: false, text: errorMessage(e) })
    } finally {
      setBusy(null)
    }
  }

  return (
    <Screen edges={['bottom']} testID="manage-party-screen">
      {msg ? <Banner tone={msg.ok ? 'success' : 'danger'} text={msg.text} testID={msg.ok ? 'manage-party-ok' : 'manage-party-error'} /> : null}

      <SectionHeader title="Üyelik başvuruları" />
      <Card testID="party-applications">
        {p.applications?.length ? (
          p.applications.map((a, i) => (
            <View key={a.player.id} style={{ gap: space.sm }}>
              {i > 0 ? <Divider /> : null}
              <PlayerLink p={a.player} />
              <View style={{ flexDirection: 'row', gap: space.sm }}>
                <Button title="Onayla" onPress={() => run(`acc-${a.player.id}`, () => api.post<PartyDto>(`/politics/parties/${id}/applications/${a.player.id}/accept`), `${a.player.username} üye oldu.`)} loading={busy === `acc-${a.player.id}`} style={{ flex: 1 }} testID="application-accept" />
                <Button title="Reddet" variant="ghost" onPress={() => run(`rej-${a.player.id}`, () => api.post<PartyDto>(`/politics/parties/${id}/applications/${a.player.id}/reject`), 'Başvuru reddedildi.')} loading={busy === `rej-${a.player.id}`} style={{ flex: 1 }} testID="application-reject" />
              </View>
            </View>
          ))
        ) : (
          <T variant="caption">Bekleyen başvuru yok.</T>
        )}
      </Card>

      <SectionHeader title="Üyeler ve görevler" />
      <Card testID="party-members-manage">
        <T variant="caption">Yönetim kurulu en fazla {PARTY_MAX_BOARD} kişidir ({boardCount} dolu). Görevleri yalnızca genel başkan değiştirir; yönetim kurulu yalnızca üyeleri çıkarabilir.</T>
        {p.roster
          .filter((m) => m.role !== 'CHAIR')
          .map((m) => (
            <View key={m.player.id} style={{ gap: space.sm }}>
              <Divider />
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
                <View style={{ flex: 1 }}>
                  <PlayerLink p={m.player} />
                </View>
                <Badge text={PARTY_ROLE_INFO[m.role]} tone={m.role === 'BOARD' ? 'gold' : 'muted'} />
              </View>
              <View style={{ flexDirection: 'row', gap: space.sm, flexWrap: 'wrap' }}>
                {chair ? (
                  <Button
                    title={m.role === 'BOARD' ? 'Üyeliğe al' : 'Yönetim kuruluna al'}
                    variant="outline"
                    onPress={() => run(`role-${m.player.id}`, () => api.patch<PartyDto>(`/politics/parties/${id}/members/${m.player.id}`, { role: m.role === 'BOARD' ? 'MEMBER' : 'BOARD' }), 'Görev güncellendi.')}
                    loading={busy === `role-${m.player.id}`}
                    testID="member-role"
                  />
                ) : null}
                {chair ? (
                  <Button
                    title="Genel başkanlığı devret"
                    variant="ghost"
                    onPress={async () => {
                      if (await confirm('Görevi devret', `${m.player.username} genel başkan olacak; sen yönetim kuruluna geçeceksin.`, 'Devret')) await run(`hand-${m.player.id}`, () => api.post<PartyDto>(`/politics/parties/${id}/handover`, { playerId: m.player.id }), 'Genel başkanlık devredildi.')
                    }}
                    loading={busy === `hand-${m.player.id}`}
                    testID="member-handover"
                  />
                ) : null}
                {chair || m.role === 'MEMBER' ? (
                  <Button
                    title="Partiden çıkar"
                    variant="danger"
                    onPress={async () => {
                      if (await confirm('Üyeyi çıkar', `${m.player.username} partiden çıkarılacak.`, 'Çıkar')) await run(`rm-${m.player.id}`, () => api.del<PartyDto>(`/politics/parties/${id}/members/${m.player.id}`), 'Üye çıkarıldı.')
                    }}
                    loading={busy === `rm-${m.player.id}`}
                    testID="member-remove"
                  />
                ) : null}
              </View>
            </View>
          ))}
      </Card>

      {chair ? (
        <>
          <SectionHeader title="Parti kasasından ödeme" />
          <Card>
            <Row label="Kasa" value={formatAkce(p.treasury?.balance ?? '0')} />
            <Field label="Üyenin oyuncu adı" value={payTo} onChangeText={setPayTo} autoCapitalize="none" testID="party-pay-to" />
            <Field label="Tutar (ak)" value={payAmount} onChangeText={(t) => setPayAmount(t.replace(/[^\d.]/g, ''))} keyboardType="number-pad" hint="Yalnızca etkin üyelere; gelir vergisi kesilir." testID="party-pay-amount" />
            <Field label="Açıklama" value={payNote} onChangeText={setPayNote} maxLength={140} placeholder="ör. Miting gideri" testID="party-pay-note" />
            <Button
              title="Ödeme yap"
              variant="outline"
              onPress={async () => {
                const n = parseAmount(payAmount)
                if (!n) return setMsg({ ok: false, text: 'Geçerli bir tutar girin.' })
                await run('pay', () => api.post<PartyDto>(`/politics/parties/${id}/payout`, { username: payTo, amount: n, note: payNote, idempotencyKey: payKey.current }), 'Ödeme yapıldı.')
                payKey.current = newIdempotencyKey()
              }}
              loading={busy === 'pay'}
              testID="party-pay"
            />
          </Card>

          <SectionHeader title="Program ve tüzük" />
          <Card>
            <Field label="İdeoloji" value={ideology} onChangeText={setIdeology} maxLength={40} testID="edit-ideology" />
            <Field label="Program" value={program} onChangeText={setProgram} maxLength={3000} multiline testID="edit-program" />
            <Field label="Tüzük" value={charter} onChangeText={setCharter} maxLength={3000} multiline testID="edit-charter" />
            <T variant="label">Üyelik</T>
            <Choice options={PARTY_JOIN_POLICIES.map((x) => ({ value: x, label: PARTY_JOIN_POLICY_INFO[x].name }))} value={policy} onChange={setPolicy} testIDPrefix="edit-policy" />
            <Button title="Kaydet" onPress={() => run('save', () => api.patch<PartyDto>(`/politics/parties/${id}`, { program, charter, ideology, joinPolicy: policy }), 'Kaydedildi.')} loading={busy === 'save'} testID="party-save" />
          </Card>
        </>
      ) : null}
    </Screen>
  )
}
