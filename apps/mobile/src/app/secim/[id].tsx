import { useLocalSearchParams } from 'expo-router'
import { useRef, useState } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import { CANDIDACY_FEE, ELECTION_KIND_INFO, ELECTION_PHASE_INFO, formatAkce, type CandidateDto, type ElectionDto } from '@hanedan/shared'
import { PartyChip, PlayerLink, electionPhaseText } from '@/components/Politics'
import { Choice } from '@/components/Dynasty'
import { Badge, Banner, Button, Card, Divider, ErrorState, Field, Icon, Loading, Row, Screen, SectionHeader, T } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { confirm, newIdempotencyKey } from '@/lib/confirm'
import { formatDateTime } from '@/lib/format'
import { useRealtimeEvent } from '@/lib/realtime'
import { useApi, useRefreshOnFocus } from '@/lib/useApi'
import { useSession } from '@/lib/session'
import { colors, radius, space } from '@/theme'

export default function ElectionScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const el = useApi<ElectionDto>(`/politics/elections/${id}`)
  const { reload: reloadSession } = useSession()
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [platform, setPlatform] = useState('')
  const [choice, setChoice] = useState<string | null>(null)
  const [outletId, setOutletId] = useState<string | null>(null)
  const [endorseTarget, setEndorseTarget] = useState<string | null>(null)
  const [endorseNote, setEndorseNote] = useState('')
  const regKey = useRef(newIdempotencyKey())
  useRefreshOnFocus(el.reload, !!el.data)
  useRealtimeEvent('election:turnout', (p) => {
    if (p.electionId === id) el.setData((d) => (d ? { ...d, turnout: p.turnout } : d))
  })
  useRealtimeEvent('election:result', (p) => {
    if (p.electionId === id) void el.reload()
  })

  if (el.loading && !el.data) return <Loading />
  if (el.error && !el.data) return <ErrorState message={el.error} onRetry={el.reload} />
  const e = el.data!
  const v = e.viewer
  const parliament = e.kind === 'PARLIAMENT'
  const active = e.list.filter((c) => c.status === 'ACTIVE')
  const myListParty = v.managesListOf
  const myList = myListParty ? active.filter((c) => c.party?.id === myListParty).sort((a, b) => (a.listRank ?? 0) - (b.listRank ?? 0)) : []

  async function run(name: string, fn: () => Promise<ElectionDto>, ok: string) {
    setBusy(name)
    setMsg(null)
    try {
      el.setData(await fn())
      setMsg({ ok: true, text: ok })
      void reloadSession()
    } catch (err) {
      setMsg({ ok: false, text: errorMessage(err) })
    } finally {
      setBusy(null)
    }
  }

  async function register() {
    if (!(await confirm('Aday ol', `${e.name} için aday olacaksın. Adaylık ücreti ${formatAkce(CANDIDACY_FEE)} hazineye ödenir ve geri verilmez.`, 'Aday ol', false))) return
    await run('register', () => api.post<ElectionDto>(`/politics/elections/${id}/candidacy`, { platform, idempotencyKey: regKey.current }), 'Adaylığın kaydedildi.')
  }

  async function vote() {
    if (!choice) return setMsg({ ok: false, text: 'Bir seçenek işaretleyin.' })
    const label = parliament ? e.parties.find((p) => p.id === choice)?.name : active.find((c) => c.id === choice)?.player.username
    if (!(await confirm('Oyunu kullan', `Oyun: ${label}. Oy gizlidir ve değiştirilemez.`, 'Oy ver', false))) return
    await run('vote', () => api.post<ElectionDto>(`/politics/elections/${id}/vote`, parliament ? { partyId: choice } : { candidateId: choice }), 'Oyun sandığa atıldı.')
  }

  async function move(c: CandidateDto, dir: -1 | 1) {
    const ids = myList.map((x) => x.id)
    const i = ids.indexOf(c.id)
    const j = i + dir
    if (j < 0 || j >= ids.length) return
    ;[ids[i], ids[j]] = [ids[j]!, ids[i]!]
    await run(`move-${c.id}`, () => api.post<ElectionDto>(`/politics/elections/${id}/list`, { candidateIds: ids }), 'Liste sırası güncellendi.')
  }

  const voteOptions = parliament
    ? e.parties.filter((p) => p.candidates > 0).map((p) => ({ id: p.id, label: `${p.name} (${p.abbreviation})`, sub: `${p.candidates} aday`, color: p.color }))
    : active.map((c) => ({ id: c.id, label: c.player.username, sub: c.party ? c.party.name : 'Bağımsız', color: c.party?.color ?? colors.textMuted }))
  const endorseOptions = parliament ? e.parties.map((p) => ({ value: p.id, label: p.abbreviation })) : active.map((c) => ({ value: c.id, label: c.player.username }))

  return (
    <Screen edges={['bottom']} testID="election-screen" refreshing={el.refreshing} onRefresh={() => void el.reload()}>
      <Card gold>
        <T variant="title" testID="election-title">
          {e.name}
        </T>
        <Badge text={ELECTION_PHASE_INFO[e.phase]} tone={e.phase === 'COUNTED' ? 'success' : 'gold'} />
        <T variant="caption">{e.text}</T>
        <Divider />
        <Row label="Durum" value={electionPhaseText(e)} />
        <Row label="Adaylık" value={formatDateTime(e.candidacyOpensAt)} />
        <Row label="Oy verme" value={`${formatDateTime(e.votingOpensAt)} – ${formatDateTime(e.votingClosesAt)}`} />
        {e.seats ? <Row label="Sandalye" value={String(e.seats)} /> : null}
        <Row label="Oy kullanan" value={`${e.turnout} / ${e.eligibleCitizens} vatandaş`} testID="election-turnout" />
      </Card>

      {msg ? <Banner tone={msg.ok ? 'success' : 'danger'} text={msg.text} testID={msg.ok ? 'election-ok' : 'election-error'} /> : null}

      {e.results ? (
        <>
          <SectionHeader title="Sonuçlar" />
          <Card testID="election-results">
            {e.results.map((r) => (
              <View key={r.party.id} style={{ gap: 4, paddingVertical: 4 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
                  <PartyChip p={r.party} />
                  <T variant="body" style={{ flex: 1 }}>
                    {r.party.name}
                  </T>
                  <T variant="label">
                    %{r.percent} · {r.votes} oy · {r.seats} sandalye
                  </T>
                </View>
                <View style={s.bar}>
                  <View style={[s.fill, { width: `${Math.min(100, Number(r.percent))}%`, backgroundColor: r.party.color }]} />
                </View>
              </View>
            ))}
            {e.vacantSeats ? <T variant="caption">{e.vacantSeats} sandalye yeterli aday olmadığı için boş kaldı; bir sonraki seçime kadar boş kalır (ara seçim yok).</T> : null}
          </Card>
        </>
      ) : null}

      {e.phase === 'VOTING' ? (
        <>
          <SectionHeader title="Oy ver" />
          <Card testID="ballot">
            {v.voted ? (
              <Banner tone="success" text="Bu seçimde oyunu kullandın. Oyun gizlidir; kime verdiğin kaydedilmez." testID="already-voted" />
            ) : v.canVote ? (
              <>
                <T variant="caption">{parliament ? 'Meclis seçiminde partiye oy verilir; sandalyeler D’Hondt yöntemiyle liste sırasına göre dağıtılır.' : 'En çok oyu alan aday kazanır.'}</T>
                {voteOptions.length ? (
                  voteOptions.map((o, i) => (
                    <Pressable key={o.id} onPress={() => setChoice(o.id)} style={[s.option, choice === o.id && s.optionOn]} accessibilityRole="radio" accessibilityState={{ selected: choice === o.id }} testID={`ballot-option-${i}`}>
                      <View style={[s.dot, { backgroundColor: o.color }]} />
                      <View style={{ flex: 1 }}>
                        <T variant="heading">{o.label}</T>
                        <T variant="caption">{o.sub}</T>
                      </View>
                      <Icon name={choice === o.id ? 'radiobox-marked' : 'radiobox-blank'} color={choice === o.id ? colors.gold : colors.textMuted} />
                    </Pressable>
                  ))
                ) : (
                  <T variant="caption">Oy verilebilecek aday yok.</T>
                )}
                <Button title="Oyumu kullan" onPress={vote} loading={busy === 'vote'} disabled={!voteOptions.length} testID="ballot-submit" />
              </>
            ) : (
              <T variant="caption" testID="vote-blocked">
                {v.voteBlockedReason ?? 'Bu seçimde oy kullanamazsın.'}
              </T>
            )}
          </Card>
        </>
      ) : null}

      {e.phase === 'CANDIDACY' || v.candidacy ? (
        <>
          <SectionHeader title="Adaylık" />
          <Card testID="candidacy-card">
            {v.candidacy ? (
              <>
                <T variant="body">
                  Bu seçimde adaysın{v.candidacy.listRank ? ` · ${v.candidacy.party?.abbreviation} listesinde ${v.candidacy.listRank}. sıra` : ''}.
                </T>
                {e.phase === 'CANDIDACY' ? (
                  <Button
                    title="Adaylıktan çekil"
                    variant="ghost"
                    onPress={async () => {
                      if (await confirm('Adaylıktan çekil', 'Adaylık ücreti geri ödenmez.', 'Çekil')) await run('withdraw', () => api.del<ElectionDto>(`/politics/elections/${id}/candidacy`), 'Adaylıktan çekildin.')
                    }}
                    loading={busy === 'withdraw'}
                    testID="candidacy-withdraw"
                  />
                ) : null}
              </>
            ) : v.canRegister ? (
              <>
                <T variant="caption">{ELECTION_KIND_INFO[e.kind].text}</T>
                <Field label="Seçim vaatlerin" value={platform} onChangeText={setPlatform} multiline maxLength={1000} placeholder="Kısa ve somut vaatler" testID="candidacy-platform" />
                <Button title={`Aday ol (${formatAkce(CANDIDACY_FEE)})`} onPress={register} loading={busy === 'register'} testID="candidacy-register" />
              </>
            ) : (
              <T variant="caption" testID="candidacy-blocked">
                {v.registerBlockedReason ?? 'Bu seçimde aday olamazsın.'}
              </T>
            )}
          </Card>
        </>
      ) : null}

      {myList.length && e.phase === 'CANDIDACY' ? (
        <>
          <SectionHeader title="Parti listesi (genel başkan)" />
          <Card testID="list-manage">
            <T variant="caption">Sandalyeler liste sırasına göre verilir. Sıralamayı ve adayları oy verme başlayana kadar düzenleyebilirsin.</T>
            {myList.map((c, i) => (
              <View key={c.id} style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
                <T variant="label" style={{ width: 24 }}>
                  {c.listRank}.
                </T>
                <View style={{ flex: 1 }}>
                  <PlayerLink p={c.player} />
                </View>
                <Button title="↑" variant="ghost" onPress={() => move(c, -1)} disabled={i === 0} loading={busy === `move-${c.id}`} testID={`list-up-${i}`} />
                <Button title="↓" variant="ghost" onPress={() => move(c, 1)} disabled={i === myList.length - 1} testID={`list-down-${i}`} />
                <Button
                  title="Çıkar"
                  variant="danger"
                  onPress={async () => {
                    if (await confirm('Listeden çıkar', `${c.player.username} listeden çıkarılacak; ücret iade edilmez.`, 'Çıkar')) await run(`rm-${c.id}`, () => api.del<ElectionDto>(`/politics/elections/${id}/candidates/${c.id}`), 'Aday listeden çıkarıldı.')
                  }}
                  loading={busy === `rm-${c.id}`}
                  testID={`list-remove-${i}`}
                />
              </View>
            ))}
          </Card>
        </>
      ) : null}

      <SectionHeader title={parliament ? `Parti listeleri (${active.length} aday)` : `Adaylar (${active.length})`} />
      <Card testID="candidate-list">
        {active.length ? (
          active.map((c, i) => (
            <View key={c.id} style={{ gap: 4 }}>
              {i > 0 ? <Divider /> : null}
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
                {c.listRank ? <T variant="label">{c.listRank}.</T> : null}
                <PartyChip p={c.party} />
                <View style={{ flex: 1 }}>
                  <PlayerLink p={c.player} />
                </View>
                {c.votes !== null ? <T variant="label">{c.votes} oy</T> : null}
                {c.elected ? <Badge text="Seçildi" tone="success" /> : null}
              </View>
              {c.platform ? <T variant="caption">{c.platform}</T> : null}
            </View>
          ))
        ) : (
          <T variant="caption">Henüz aday yok.{e.phase === 'CANDIDACY' || e.phase === 'SCHEDULED' ? ' Adaylık süresinde her uygun vatandaş başvurabilir.' : ' Aday çıkmazsa makam boş kalır.'}</T>
        )}
      </Card>

      <SectionHeader title="Basın destekleri" />
      <Card testID="endorsements">
        {e.endorsements.length ? (
          e.endorsements.map((d) => (
            <View key={d.outlet.id} style={{ gap: 2, paddingVertical: 4 }}>
              <T variant="body">
                {d.outlet.name} → {d.party ? d.party.abbreviation : d.candidate?.username}
              </T>
              {d.note ? <T variant="caption">{d.note}</T> : null}
            </View>
          ))
        ) : (
          <T variant="caption">Henüz hiçbir yayın kuruluşu destek açıklamadı.</T>
        )}
        {v.outlets.length && e.phase !== 'COUNTED' ? (
          <>
            <Divider />
            <T variant="label">Yayın kuruluşun adına destek açıkla</T>
            <Choice options={v.outlets.map((o) => ({ value: o.id, label: `${o.name}${o.endorsed ? ' ✓' : ''}` }))} value={outletId ?? ''} onChange={setOutletId} testIDPrefix="endorse-outlet" />
            {endorseOptions.length ? <Choice options={endorseOptions} value={endorseTarget ?? ''} onChange={setEndorseTarget} testIDPrefix="endorse-target" /> : <T variant="caption">Desteklenecek aday ya da parti yok.</T>}
            <Field label="Gerekçe" value={endorseNote} onChangeText={setEndorseNote} maxLength={280} testID="endorse-note" />
            <View style={{ flexDirection: 'row', gap: space.sm }}>
              <Button
                title="Destekle"
                variant="outline"
                style={{ flex: 1 }}
                disabled={!outletId || !endorseTarget}
                onPress={() => run('endorse', () => api.post<ElectionDto>(`/politics/elections/${id}/endorse`, { outletId, note: endorseNote, ...(parliament ? { partyId: endorseTarget } : { candidateId: endorseTarget }) }), 'Destek yayınlandı.')}
                loading={busy === 'endorse'}
                testID="endorse-submit"
              />
              {v.outlets.find((o) => o.id === outletId)?.endorsed ? (
                <Button title="Desteği geri çek" variant="ghost" style={{ flex: 1 }} onPress={() => run('unendorse', () => api.post<ElectionDto>(`/politics/elections/${id}/unendorse`, { outletId }), 'Destek geri çekildi.')} loading={busy === 'unendorse'} testID="endorse-remove" />
              ) : null}
            </View>
          </>
        ) : null}
      </Card>
    </Screen>
  )
}

const s = StyleSheet.create({
  bar: { height: 6, borderRadius: 3, backgroundColor: colors.surfaceHigh, overflow: 'hidden' },
  fill: { height: 6 },
  option: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border },
  optionOn: { borderColor: colors.gold, backgroundColor: colors.goldDim },
  dot: { width: 14, height: 14, borderRadius: 7 },
})
