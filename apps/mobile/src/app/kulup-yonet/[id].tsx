import { router, useLocalSearchParams } from 'expo-router'
import { useRef, useState } from 'react'
import { View } from 'react-native'
import { ATHLETE_CONTRACT_MAX_DAYS, ATHLETE_CONTRACT_MIN_DAYS, MAX_BOARD_MEMBERS, formatAkce, transferOfferSchema, type ClubDto, type LeagueBriefDto, type TransferDto } from '@hanedan/shared'
import { Banner, Button, Card, Divider, ErrorState, Field, Loading, Row, Screen, SectionHeader, T } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { confirm, newIdempotencyKey } from '@/lib/confirm'
import { parseAmount } from '@/lib/format'
import { useApi } from '@/lib/useApi'
import { space } from '@/theme'

export default function ManageClub() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const c = useApi<ClubDto>(`/sports/clubs/${id}`)
  const leagues = useApi<LeagueBriefDto[]>('/sports/leagues')
  const [player, setPlayer] = useState('')
  const [signing, setSigning] = useState('0')
  const [fee, setFee] = useState('0')
  const [days, setDays] = useState('30')
  const [note, setNote] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [boardName, setBoardName] = useState('')
  const [deposit, setDeposit] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const depKey = useRef(newIdempotencyKey())

  if (c.loading && !c.data) return <Loading />
  if (c.error && !c.data) return <ErrorState message={c.error} onRetry={c.reload} />
  const d = c.data!
  if (!d.viewer.canManage) return <ErrorState message="Bu sayfayı yalnızca kulüp başkanı ve yönetim kurulu kullanabilir." onRetry={c.reload} />
  const league = leagues.data?.find((l) => l.sport === d.sport)

  async function run(name: string, fn: () => Promise<unknown>, ok: string) {
    setBusy(name)
    setMsg(null)
    try {
      const r = await fn()
      if (r && typeof r === 'object' && 'viewer' in r && 'squad' in r) c.setData(r as ClubDto)
      else await c.reload()
      setMsg({ ok: true, text: ok })
      return true
    } catch (e) {
      setMsg({ ok: false, text: errorMessage(e) })
      return false
    } finally {
      setBusy(null)
    }
  }

  async function offer() {
    const r = transferOfferSchema.safeParse({ username: player, signingFee: parseAmount(signing) ?? -1, transferFee: parseAmount(fee) ?? -1, contractDays: Number(days || 0), note })
    if (!r.success) return setErrors(Object.fromEntries(r.error.issues.map((i) => [String(i.path[0]), i.message])))
    setErrors({})
    const ok = await run('offer', () => api.post<TransferDto>(`/sports/clubs/${id}/transfers`, r.data), 'Teklif gönderildi. Oyuncu (ve varsa kulübünün başkanı) kabul edince transfer gerçekleşir.')
    if (ok) setPlayer('')
  }

  return (
    <Screen edges={['bottom']} testID="manage-club-screen">
      {msg ? <Banner tone={msg.ok ? 'success' : 'danger'} text={msg.text} testID={msg.ok ? 'manage-club-ok' : 'manage-club-error'} /> : null}
      <Card>
        <Row label="Bütçe" value={d.budget ? formatAkce(d.budget.balance) : '—'} />
        <Row label="Kadro" value={`${d.athletes} / ${d.squadTarget}${d.emptySlots ? ` (${d.emptySlots} boş)` : ''}`} />
      </Card>

      <SectionHeader title="Transfer teklifi" />
      <Card testID="offer-form">
        <View style={{ gap: space.md }}>
          <Field label="Oyuncu adı" value={player} onChangeText={setPlayer} autoCapitalize="none" error={errors.username} testID="offer-username" />
          <Field label="İmza ücreti (ak, oyuncuya; gelir vergisi kesilir)" value={signing} onChangeText={(v) => setSigning(v.replace(/\D/g, ''))} keyboardType="number-pad" error={errors.signingFee} testID="offer-signing" />
          <Field label="Bonservis bedeli (ak, oyuncunun kulübüne; serbest oyuncuda 0)" value={fee} onChangeText={(v) => setFee(v.replace(/\D/g, ''))} keyboardType="number-pad" error={errors.transferFee} testID="offer-fee" />
          <Field label={`Sözleşme (gün, ${ATHLETE_CONTRACT_MIN_DAYS}–${ATHLETE_CONTRACT_MAX_DAYS})`} value={days} onChangeText={(v) => setDays(v.replace(/\D/g, ''))} keyboardType="number-pad" error={errors.contractDays} testID="offer-days" />
          <Field label="Not (isteğe bağlı)" value={note} onChangeText={setNote} maxLength={280} testID="offer-note" />
          <T variant="caption">Ödeme, transfer tamamlandığında kulüp bütçesinden yapılır; teklif 3 gün geçerlidir.</T>
          <Button title="Teklif gönder" onPress={offer} loading={busy === 'offer'} testID="offer-submit" />
          <Button title="Transfer tekliflerini gör" variant="ghost" onPress={() => router.push('/transferler')} testID="offer-list" />
        </View>
      </Card>

      {league ? (
        <>
          <SectionHeader title="Lig" />
          <Card testID="league-register">
            <T variant="body">{league.name}</T>
            {d.league ? (
              <T variant="caption">Kulüp bu lige kayıtlı.</T>
            ) : league.status === 'OPEN' ? (
              <Button title="Lige kaydol" variant="outline" onPress={() => run('reg', () => api.post(`/sports/leagues/${league.id}/register`, { clubId: id }), 'Lige kaydolundu.')} loading={busy === 'reg'} testID="league-register-submit" />
            ) : (
              <T variant="caption">Bu sezonun ligi sona erdi.</T>
            )}
          </Card>
        </>
      ) : null}

      {d.viewer.isPresident ? (
        <>
          <SectionHeader title={`Yönetim kurulu (en fazla ${MAX_BOARD_MEMBERS})`} />
          <Card testID="board-manage">
            {d.board.map((b) => (
              <View key={b.player.id} style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
                <View style={{ flex: 1 }}>
                  <Row label={b.player.username} value={b.status === 'INVITED' ? 'Davet bekliyor' : 'Üye'} />
                </View>
                <Button
                  title="Çıkar"
                  variant="ghost"
                  onPress={async () => {
                    if (await confirm('Kuruldan çıkar', `${b.player.username} yönetim kurulundan çıkarılacak.`, 'Çıkar')) await run(`rm-${b.player.id}`, () => api.del(`/sports/clubs/${id}/members/${b.player.id}`), 'Çıkarıldı.')
                  }}
                  loading={busy === `rm-${b.player.id}`}
                  testID="board-remove"
                />
              </View>
            ))}
            <Divider />
            <Field label="Oyuncu adı" value={boardName} onChangeText={setBoardName} autoCapitalize="none" testID="board-username" />
            <Button
              title="Kurula davet et"
              variant="outline"
              disabled={boardName.trim().length < 3}
              onPress={async () => {
                if (await run('board', () => api.post<ClubDto>(`/sports/clubs/${id}/board`, { username: boardName.trim() }), 'Davet gönderildi.')) setBoardName('')
              }}
              loading={busy === 'board'}
              testID="board-invite-submit"
            />
          </Card>

          <SectionHeader title="Sporcular" />
          <Card>
            {d.squad.length ? (
              d.squad.map((a) => (
                <View key={a.player.id} style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
                  <View style={{ flex: 1 }}>
                    <Row label={a.player.username} value={`form ${a.form}`} />
                  </View>
                  <Button
                    title="Sözleşmeyi bitir"
                    variant="ghost"
                    onPress={async () => {
                      if (await confirm('Sözleşmeyi bitir', `${a.player.username} kadrodan çıkarılacak (tazminat yok).`, 'Bitir')) await run(`rel-${a.player.id}`, () => api.del(`/sports/clubs/${id}/members/${a.player.id}`), 'Sözleşme bitirildi.')
                    }}
                    loading={busy === `rel-${a.player.id}`}
                    testID="athlete-release"
                  />
                </View>
              ))
            ) : (
              <T variant="caption">Kadroda sporcu yok.</T>
            )}
          </Card>
        </>
      ) : null}

      <SectionHeader title="Bütçeye katkı" />
      <Card>
        <Field label="Tutar (ak, kendi hesabından)" value={deposit} onChangeText={(v) => setDeposit(v.replace(/\D/g, ''))} keyboardType="number-pad" testID="club-deposit-amount" />
        <Button
          title="Bütçeye aktar"
          variant="outline"
          disabled={!parseAmount(deposit)}
          onPress={async () => {
            if (await run('dep', () => api.post<ClubDto>(`/sports/clubs/${id}/deposit`, { amount: parseAmount(deposit), idempotencyKey: depKey.current }), 'Bütçeye aktarıldı.')) {
              depKey.current = newIdempotencyKey()
              setDeposit('')
            }
          }}
          loading={busy === 'dep'}
          testID="club-deposit-submit"
        />
        <T variant="caption">Kulüp bütçesinden yalnızca imza ücreti ve bonservis ödenir; kişisel hesaba para çekilemez. Sporcu maaşları ve kulüp satışı henüz geliştirilmedi.</T>
      </Card>
    </Screen>
  )
}
