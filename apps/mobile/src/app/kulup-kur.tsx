import { router } from 'expo-router'
import { useRef, useState } from 'react'
import { KeyboardAvoidingView, Platform, View } from 'react-native'
import { CLUB_FOUNDING_FEE, CLUB_MIN_BUDGET, SPORT_INFO, formatAkce, foundClubSchema, type ClubDto, type Sport } from '@hanedan/shared'
import { SPORT_OPTIONS } from '@/components/MediaSports'
import { Choice } from '@/components/Dynasty'
import { Banner, Button, Card, Divider, Field, Row, Screen, T } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { confirm, newIdempotencyKey } from '@/lib/confirm'
import { parseAmount } from '@/lib/format'
import { useSession } from '@/lib/session'
import { space } from '@/theme'

export default function FoundClub() {
  const { reload: reloadSession } = useSession()
  const [name, setName] = useState('')
  const [sport, setSport] = useState<Sport>('FOOTBALL')
  const [description, setDescription] = useState('')
  const [budget, setBudget] = useState(String(CLUB_MIN_BUDGET))
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const key = useRef(newIdempotencyKey())
  const b = parseAmount(budget) ?? 0
  const total = CLUB_FOUNDING_FEE + b

  async function submit() {
    const r = foundClubSchema.safeParse({ name, sport, description, budget: parseAmount(budget) ?? -1, idempotencyKey: key.current })
    if (!r.success) return setErrors(Object.fromEntries(r.error.issues.map((i) => [String(i.path[0]), i.message])))
    setErrors({})
    if (!(await confirm('Kulübü kur', `${r.data.name} kurulacak. Hesabından ${formatAkce(total)} çekilecek (harç ${formatAkce(CLUB_FOUNDING_FEE)} Devlet Hazinesi'ne, ${formatAkce(b)} kulüp bütçesine).`, 'Kur', false))) return
    setBusy(true)
    setError(null)
    try {
      const c = await api.post<ClubDto>('/sports/clubs', r.data)
      void reloadSession()
      router.replace(`/kulup/${c.id}`)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen edges={['bottom']} testID="found-club-screen">
        <Card>
          <View style={{ gap: space.md }}>
            <Field label="Kulüp adı" value={name} onChangeText={setName} maxLength={40} placeholder="ör. Kartal Spor Kulübü" error={errors.name} testID="club-name" />
            <T variant="label">Spor dalı</T>
            <Choice options={SPORT_OPTIONS} value={sport} onChange={setSport} testIDPrefix="club-sport" />
            <T variant="caption">Hedef kadro: {SPORT_INFO[sport].squad} sporcu. Kadro yalnızca transfer teklifini kabul eden gerçek oyunculardan oluşur.</T>
            <Field label="Tanıtım (isteğe bağlı)" value={description} onChangeText={setDescription} maxLength={500} multiline testID="club-description" />
            <Field label={`Başlangıç bütçesi (ak, en az ${CLUB_MIN_BUDGET.toLocaleString('tr-TR')})`} value={budget} onChangeText={(v) => setBudget(v.replace(/[^\d.]/g, ''))} keyboardType="number-pad" error={errors.budget} hint="Bütçeden yalnızca imza ücreti ve bonservis ödenir; sponsorluk ve katkılar bütçeye girer." testID="club-budget" />
          </View>
        </Card>
        <Card>
          <Row label="Kuruluş harcı (Devlet Hazinesi)" value={formatAkce(CLUB_FOUNDING_FEE)} />
          <Row label="Kulüp bütçesine" value={formatAkce(b)} />
          <Divider />
          <Row label="Hesabından çekilecek" value={<T variant="heading" testID="club-total">{formatAkce(total)}</T>} />
          <T variant="caption">Kulüp başkanı sen olursun. Aynı anda yalnızca bir kulübün başkanı olabilirsin.</T>
        </Card>
        {error ? <Banner text={error} testID="club-error" /> : null}
        <Button title="Kulübü kur" onPress={submit} loading={busy} testID="club-submit" />
      </Screen>
    </KeyboardAvoidingView>
  )
}
