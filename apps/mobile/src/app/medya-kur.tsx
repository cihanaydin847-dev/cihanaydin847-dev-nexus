import { router } from 'expo-router'
import { useRef, useState } from 'react'
import { KeyboardAvoidingView, Platform, View } from 'react-native'
import { MAX_OUTLETS_OWNED, MEDIA_FOUNDING_FEE, MEDIA_MIN_CAPITAL, formatAkce, foundOutletSchema, type MediaType, type OutletDto } from '@hanedan/shared'
import { MEDIA_TYPE_OPTIONS } from '@/components/MediaSports'
import { Choice } from '@/components/Dynasty'
import { Banner, Button, Card, Divider, Field, Row, Screen, T } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { confirm, newIdempotencyKey } from '@/lib/confirm'
import { parseAmount } from '@/lib/format'
import { useSession } from '@/lib/session'
import { space } from '@/theme'

export default function FoundOutlet() {
  const { reload: reloadSession } = useSession()
  const [name, setName] = useState('')
  const [type, setType] = useState<MediaType>('NEWSPAPER')
  const [description, setDescription] = useState('')
  const [capital, setCapital] = useState(String(MEDIA_MIN_CAPITAL))
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const key = useRef(newIdempotencyKey())
  const cap = parseAmount(capital) ?? 0
  const total = MEDIA_FOUNDING_FEE + cap

  async function submit() {
    const r = foundOutletSchema.safeParse({ name, type, description, capital: parseAmount(capital) ?? -1, idempotencyKey: key.current })
    if (!r.success) return setErrors(Object.fromEntries(r.error.issues.map((i) => [String(i.path[0]), i.message])))
    setErrors({})
    if (!(await confirm('Kuruluşu kur', `${r.data.name} kurulacak. Hesabından ${formatAkce(total)} çekilecek (harç ${formatAkce(MEDIA_FOUNDING_FEE)} Devlet Hazinesi'ne, ${formatAkce(cap)} kuruluş kasasına).`, 'Kur', false))) return
    setBusy(true)
    setError(null)
    try {
      const o = await api.post<OutletDto>('/media/outlets', r.data)
      void reloadSession()
      router.replace(`/medya/${o.id}`)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen edges={['bottom']} testID="found-outlet-screen">
        <Card>
          <View style={{ gap: space.md }}>
            <Field label="Kuruluş adı" value={name} onChangeText={setName} maxLength={40} placeholder="ör. Sabah Postası" error={errors.name} testID="outlet-name" />
            <T variant="label">Tür</T>
            <Choice options={MEDIA_TYPE_OPTIONS} value={type} onChange={setType} testIDPrefix="outlet-type" />
            <Field label="Tanıtım (isteğe bağlı)" value={description} onChangeText={setDescription} maxLength={500} multiline error={errors.description} testID="outlet-description" />
            <Field label={`Başlangıç sermayesi (ak, en az ${MEDIA_MIN_CAPITAL.toLocaleString('tr-TR')})`} value={capital} onChangeText={(v) => setCapital(v.replace(/[^\d.]/g, ''))} keyboardType="number-pad" error={errors.capital} hint="Sermaye kuruluş kasasına geçer. Kasadan sahip, kendisine ya da kadroya (gelir vergisi kesilerek) ödeme yapabilir." testID="outlet-capital" />
          </View>
        </Card>
        <Card>
          <Row label="Kuruluş harcı (Devlet Hazinesi)" value={formatAkce(MEDIA_FOUNDING_FEE)} />
          <Row label="Kuruluş kasasına" value={formatAkce(cap)} />
          <Divider />
          <Row label="Hesabından çekilecek" value={<T variant="heading" testID="outlet-total">{formatAkce(total)}</T>} />
          <T variant="caption">Kuruluşun sahibi ve genel yayın yönetmeni sen olursun. Aynı anda en fazla {MAX_OUTLETS_OWNED} kuruluşun sahibi olabilirsin.</T>
        </Card>
        {error ? <Banner text={error} testID="outlet-error" /> : null}
        <Button title="Kuruluşu kur" onPress={submit} loading={busy} testID="outlet-submit" />
      </Screen>
    </KeyboardAvoidingView>
  )
}
