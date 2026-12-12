import { router } from 'expo-router'
import { useRef, useState } from 'react'
import { KeyboardAvoidingView, Platform, View } from 'react-native'
import { COMPANY_FOUNDING_FEE, COMPANY_MIN_CAPITAL, COMPANY_TOTAL_SHARES, MAX_COMPANIES_AS_CEO, formatAkce, foundCompanySchema, type CompanyDto, type Sector } from '@hanedan/shared'
import { SECTOR_OPTIONS } from '@/components/Companies'
import { Choice } from '@/components/Dynasty'
import { Banner, Button, Card, Divider, Field, Row, Screen, T } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { confirm, newIdempotencyKey } from '@/lib/confirm'
import { parseAmount } from '@/lib/format'
import { useSession } from '@/lib/session'
import { space } from '@/theme'

export default function FoundCompany() {
  const { reload: reloadSession } = useSession()
  const [name, setName] = useState('')
  const [sector, setSector] = useState<Sector>('TRADE')
  const [description, setDescription] = useState('')
  const [capital, setCapital] = useState(String(COMPANY_MIN_CAPITAL))
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const key = useRef(newIdempotencyKey())
  const cap = parseAmount(capital) ?? 0
  const total = COMPANY_FOUNDING_FEE + cap

  async function submit() {
    const r = foundCompanySchema.safeParse({ name, sector, description, capital: parseAmount(capital) ?? -1, idempotencyKey: key.current })
    if (!r.success) return setErrors(Object.fromEntries(r.error.issues.map((i) => [String(i.path[0]), i.message])))
    setErrors({})
    if (!(await confirm('Şirketi kur', `${r.data.name} kurulacak. Hesabından ${formatAkce(total)} çekilecek (harç ${formatAkce(COMPANY_FOUNDING_FEE)} Devlet Hazinesi'ne, ${formatAkce(cap)} şirket kasasına).`, 'Kur', false))) return
    setBusy(true)
    setError(null)
    try {
      const c = await api.post<CompanyDto>('/companies', r.data)
      void reloadSession()
      router.replace(`/sirket/${c.id}`)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen edges={['bottom']} testID="found-company-screen">
        <Card>
          <View style={{ gap: space.md }}>
            <Field label="Şirket adı" value={name} onChangeText={setName} maxLength={40} placeholder="ör. Doğu Ticaret A.Ş." error={errors.name} testID="company-name" />
            <T variant="label">Sektör</T>
            <Choice options={SECTOR_OPTIONS} value={sector} onChange={setSector} testIDPrefix="company-sector" />
            <Field label="Tanıtım (isteğe bağlı)" value={description} onChangeText={setDescription} maxLength={500} multiline error={errors.description} testID="company-description" />
            <Field label={`Başlangıç sermayesi (ak, en az ${COMPANY_MIN_CAPITAL.toLocaleString('tr-TR')})`} value={capital} onChangeText={(v) => setCapital(v.replace(/[^\d.]/g, ''))} keyboardType="number-pad" error={errors.capital} hint="Sermaye şirket kasasına geçer; maaş ve giderler buradan ödenir. Geri almanın yolu kâr payı ya da tasfiyedir." testID="company-capital" />
          </View>
        </Card>
        <Card>
          <Row label="Kuruluş harcı (Devlet Hazinesi)" value={formatAkce(COMPANY_FOUNDING_FEE)} />
          <Row label="Şirket kasasına" value={formatAkce(cap)} />
          <Divider />
          <Row label="Hesabından çekilecek" value={<T variant="heading" testID="found-total">{formatAkce(total)}</T>} />
          <T variant="caption">
            {COMPANY_TOTAL_SHARES.toLocaleString('tr-TR')} hissenin tamamı sana ait olur ve genel müdür sen olursun. Aynı anda en fazla {MAX_COMPANIES_AS_CEO} şirketin genel müdürü olabilirsin.
          </T>
        </Card>
        {error ? <Banner text={error} testID="found-error" /> : null}
        <Button title="Şirketi kur" onPress={submit} loading={busy} testID="found-submit" />
      </Screen>
    </KeyboardAvoidingView>
  )
}
