import { router } from 'expo-router'
import { useRef, useState } from 'react'
import { KeyboardAvoidingView, Platform, Pressable, View } from 'react-native'
import { PARTY_COLORS, PARTY_FOUNDING_FEE, PARTY_JOIN_POLICIES, PARTY_JOIN_POLICY_INFO, formatAkce, foundPartySchema, type PartyDto, type PartyJoinPolicy } from '@hanedan/shared'
import { Choice } from '@/components/Dynasty'
import { Banner, Button, Card, Field, Row, Screen, T } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { confirm, newIdempotencyKey } from '@/lib/confirm'
import { useSession } from '@/lib/session'
import { colors, space } from '@/theme'

export default function FoundParty() {
  const { reload: reloadSession } = useSession()
  const [name, setName] = useState('')
  const [abbreviation, setAbbreviation] = useState('')
  const [color, setColor] = useState<(typeof PARTY_COLORS)[number]>(PARTY_COLORS[1])
  const [ideology, setIdeology] = useState('')
  const [program, setProgram] = useState('')
  const [charter, setCharter] = useState('')
  const [joinPolicy, setJoinPolicy] = useState<PartyJoinPolicy>('OPEN')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const key = useRef(newIdempotencyKey())

  async function submit() {
    const r = foundPartySchema.safeParse({ name, abbreviation, color, ideology, program, charter, joinPolicy, idempotencyKey: key.current })
    if (!r.success) return setErrors(Object.fromEntries(r.error.issues.map((i) => [String(i.path[0]), i.message])))
    setErrors({})
    if (!(await confirm('Partiyi kur', `${r.data.name} (${r.data.abbreviation}) kurulacak. Kuruluş harcı ${formatAkce(PARTY_FOUNDING_FEE)} Devlet Hazinesi'ne ödenir. Genel başkan sen olursun.`, 'Kur', false))) return
    setBusy(true)
    setError(null)
    try {
      const p = await api.post<PartyDto>('/politics/parties', r.data)
      void reloadSession()
      router.replace(`/parti/${p.id}`)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen edges={['bottom']} testID="found-party-screen">
        <Card>
          <View style={{ gap: space.md }}>
            <Field label="Parti adı" value={name} onChangeText={setName} maxLength={40} placeholder="ör. Halk Birliği Partisi" error={errors.name} testID="party-name" />
            <Field label="Kısaltma (2–6 harf)" value={abbreviation} onChangeText={setAbbreviation} maxLength={6} autoCapitalize="characters" placeholder="ör. HBP" error={errors.abbreviation} testID="party-abbreviation" />
            <T variant="label">Renk</T>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }} accessibilityRole="radiogroup">
              {PARTY_COLORS.map((c, i) => (
                <Pressable
                  key={c}
                  onPress={() => setColor(c)}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: color === c }}
                  accessibilityLabel={`Renk ${i + 1}`}
                  testID={`party-color-${i}`}
                  style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: c, borderWidth: 3, borderColor: color === c ? colors.goldBright : 'transparent' }}
                />
              ))}
            </View>
            <Field label="İdeoloji (isteğe bağlı)" value={ideology} onChangeText={setIdeology} maxLength={40} placeholder="ör. Liberal, merkez sol" error={errors.ideology} testID="party-ideology" />
            <Field label="Parti programı" value={program} onChangeText={setProgram} maxLength={3000} multiline placeholder="Partinin hedefleri ve politikaları" error={errors.program} testID="party-program" />
            <Field label="Parti tüzüğü" value={charter} onChangeText={setCharter} maxLength={3000} multiline placeholder="Üyelik, görevler, karar alma kuralları" error={errors.charter} testID="party-charter" />
            <T variant="label">Üyelik</T>
            <Choice options={PARTY_JOIN_POLICIES.map((p) => ({ value: p, label: PARTY_JOIN_POLICY_INFO[p].name }))} value={joinPolicy} onChange={setJoinPolicy} testIDPrefix="party-policy" />
            <T variant="caption">{PARTY_JOIN_POLICY_INFO[joinPolicy].text}</T>
          </View>
        </Card>
        <Card>
          <Row label="Kuruluş harcı (Devlet Hazinesi)" value={formatAkce(PARTY_FOUNDING_FEE)} />
          <T variant="caption">Aynı anda tek partinin üyesi olunabilir. Merkez Bankası Başkanı ve adayları partiye üye olamaz.</T>
        </Card>
        {error ? <Banner text={error} testID="party-error" /> : null}
        <Button title="Partiyi kur" onPress={submit} loading={busy} testID="party-submit" />
      </Screen>
    </KeyboardAvoidingView>
  )
}
