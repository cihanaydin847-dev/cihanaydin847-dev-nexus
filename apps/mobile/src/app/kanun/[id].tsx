import { useLocalSearchParams } from 'expo-router'
import { useState } from 'react'
import { View } from 'react-native'
import { LAW_KIND_INFO, LAW_STATUS_INFO, LAW_VOTE_CHOICES, LAW_VOTE_INFO, type LawDto, type LawVoteChoice } from '@hanedan/shared'
import { PlayerLink } from '@/components/Politics'
import { Badge, Banner, Button, Card, Divider, ErrorState, Field, Loading, Row, Screen, SectionHeader, T } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { confirm } from '@/lib/confirm'
import { formatDateTime } from '@/lib/format'
import { useRealtimeEvent } from '@/lib/realtime'
import { useApi, useRefreshOnFocus } from '@/lib/useApi'
import { space } from '@/theme'

export default function LawScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const law = useApi<LawDto>(`/politics/laws/${id}`)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [reason, setReason] = useState('')
  useRefreshOnFocus(law.reload, !!law.data)
  useRealtimeEvent('law:updated', (p) => {
    if (p.lawId === id) void law.reload()
  })

  if (law.loading && !law.data) return <Loading />
  if (law.error && !law.data) return <ErrorState message={law.error} onRetry={law.reload} />
  const l = law.data!
  const v = l.viewer
  const majority = Math.floor(l.seats / 2) + 1

  async function run(name: string, fn: () => Promise<LawDto>, ok: string) {
    setBusy(name)
    setMsg(null)
    try {
      law.setData(await fn())
      setMsg({ ok: true, text: ok })
    } catch (e) {
      setMsg({ ok: false, text: errorMessage(e) })
    } finally {
      setBusy(null)
    }
  }

  async function vote(choice: LawVoteChoice) {
    if (!(await confirm('Oyunu kullan', `Oyun: ${LAW_VOTE_INFO[choice]}. Meclis oyları açıktır ve değiştirilemez.`, 'Oy ver', false))) return
    await run(`vote-${choice}`, () => api.post<LawDto>(`/politics/laws/${id}/vote`, { choice }), 'Oyun kaydedildi.')
  }

  return (
    <Screen edges={['bottom']} testID="law-screen" refreshing={law.refreshing} onRefresh={() => void law.reload()}>
      <Card gold>
        <T variant="caption">
          {LAW_KIND_INFO[l.kind].name} · No. {l.number}
        </T>
        <T variant="title" testID="law-title-text">
          {l.title}
        </T>
        <Badge text={LAW_STATUS_INFO[l.status]} tone={l.status === 'VOTING' ? 'gold' : l.status === 'PASSED' ? 'success' : 'muted'} />
        {l.effect ? (
          <T variant="body" testID="law-effect">
            {l.effect}
          </T>
        ) : null}
        <Divider />
        <Row label="Teklif eden" value={<PlayerLink p={l.proposer} />} />
        <Row label="Kabul / Ret / Çekimser" value={`${l.yes} / ${l.no} / ${l.abstain}`} testID="law-tally" />
        <Row label="Gereken kabul" value={`${majority} / ${l.seats} dolu sandalye`} />
        <Row label={l.status === 'VOTING' ? 'Oylama biter' : 'Karar'} value={formatDateTime(l.decidedAt ?? l.votingEndsAt)} />
        {l.statusNote ? <T variant="caption" testID="law-status-note">{l.statusNote}</T> : null}
      </Card>

      {msg ? <Banner tone={msg.ok ? 'success' : 'danger'} text={msg.text} testID={msg.ok ? 'law-ok' : 'law-action-error'} /> : null}

      {l.status === 'VOTING' ? (
        <Card testID="law-vote-card">
          {v.isMp ? (
            v.myVote ? (
              <T variant="body" testID="law-my-vote">
                Oyun: {LAW_VOTE_INFO[v.myVote]}
              </T>
            ) : (
              <View style={{ flexDirection: 'row', gap: space.sm }}>
                {LAW_VOTE_CHOICES.map((c) => (
                  <Button key={c} title={LAW_VOTE_INFO[c]} variant={c === 'YES' ? 'gold' : c === 'NO' ? 'danger' : 'outline'} style={{ flex: 1 }} onPress={() => vote(c)} loading={busy === `vote-${c}`} testID={`law-vote-${c}`} />
                ))}
              </View>
            )
          ) : (
            <T variant="caption">Yalnızca milletvekilleri oy kullanabilir.</T>
          )}
          {v.canWithdraw ? (
            <Button title="Teklifi geri çek" variant="ghost" onPress={() => run('withdraw', () => api.post<LawDto>(`/politics/laws/${id}/withdraw`), 'Teklif geri çekildi.')} loading={busy === 'withdraw'} testID="law-withdraw" />
          ) : null}
          {v.canRemove ? (
            <>
              <Divider />
              <T variant="label">Meclis Başkanı: gündemden kaldır</T>
              <Field label="Gerekçe" value={reason} onChangeText={setReason} maxLength={280} hint="Yalnızca henüz oy almamış genel kanun teklifleri kaldırılabilir; gerekçe herkese açıktır." testID="law-remove-reason" />
              <Button title="Gündemden kaldır" variant="danger" onPress={() => run('remove', () => api.post<LawDto>(`/politics/laws/${id}/remove`, { reason }), 'Teklif gündemden kaldırıldı.')} loading={busy === 'remove'} testID="law-remove" />
            </>
          ) : null}
        </Card>
      ) : null}

      <SectionHeader title={l.kind === 'GENERAL' ? 'Kanun metni' : 'Gerekçe'} />
      <Card>
        <T variant="body">{l.body || '—'}</T>
      </Card>

      <SectionHeader title={`Oylar (${l.votes.length})`} />
      <Card testID="law-votes">
        {l.votes.length ? (
          l.votes.map((x) => (
            <Row key={x.player.id} label={`${x.player.username}${x.party ? ` (${x.party})` : ''}`} value={LAW_VOTE_INFO[x.choice]} />
          ))
        ) : (
          <T variant="caption">Henüz oy kullanılmadı.</T>
        )}
      </Card>
    </Screen>
  )
}
