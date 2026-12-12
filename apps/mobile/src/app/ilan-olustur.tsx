import { router, useLocalSearchParams } from 'expo-router'
import { useState } from 'react'
import { KeyboardAvoidingView, Platform, View } from 'react-native'
import { CONTRACT_MAX_DAYS, SALARY_MAX, createListingSchema, formatAkce, type EmployerDashboardDto, type Occupation } from '@hanedan/shared'
import { OCCUPATION_OPTIONS } from '@/components/Career'
import { Choice } from '@/components/Dynasty'
import { Banner, Button, Card, ErrorState, Field, Loading, Screen, T } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { useApi } from '@/lib/useApi'
import { space } from '@/theme'

export default function CreateListing() {
  const dash = useApi<EmployerDashboardDto>('/careers/employer')
  const { employerId } = useLocalSearchParams<{ employerId?: string }>()
  const [employer, setEmployer] = useState<string>(employerId ?? '')
  const [occupation, setOccupation] = useState<Occupation>('JOURNALIST')
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [salary, setSalary] = useState('')
  const [openings, setOpenings] = useState('1')
  const [duration, setDuration] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  if (dash.loading && !dash.data) return <Loading />
  if (dash.error && !dash.data) return <ErrorState message={dash.error} onRetry={dash.reload} />
  if (!dash.data) return null
  const employers = dash.data.employers.map((e) => ({ value: e.id, label: e.name }))
  const selected = dash.data.employers.find((e) => e.id === employer) ?? dash.data.employers[0]!

  async function submit() {
    const input = {
      employerType: selected.type,
      ...(selected.type === 'DYNASTY' ? { dynastyId: selected.id } : {}),
      ...(selected.type === 'COMPANY' ? { companyId: selected.id } : {}),
      occupation,
      title,
      description,
      dailySalary: Number(salary || 'x'),
      openings: Number(openings || 'x'),
      durationDays: duration.trim() ? Number(duration) : null,
    }
    const r = createListingSchema.safeParse(input)
    if (!r.success) {
      setErrors(Object.fromEntries(r.error.issues.map((i) => [String(i.path[0]), i.message])))
      return
    }
    setErrors({})
    setBusy(true)
    setError(null)
    try {
      const l = await api.post<{ id: string }>('/careers/listings', r.data)
      router.replace(`/ilan-yonet/${l.id}`)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen edges={['bottom']} testID="create-listing-screen">
        {error ? <Banner text={error} testID="create-listing-error" /> : null}
        <Card>
          <T variant="label">İşveren</T>
          <Choice options={employers} value={selected.id} onChange={setEmployer} testIDPrefix="employer" />
          <T variant="caption">{selected.type === 'DYNASTY' ? 'Maaşlar hanedan kasasından ödenir.' : selected.type === 'COMPANY' ? 'Maaşlar şirket kasasından ödenir; her çalışan şirketin satış ve sözleşme kapasitesini artırır.' : 'Maaşlar kendi ana hesabından ödenir.'}</T>
        </Card>
        <Card>
          <T variant="label">Meslek</T>
          <Choice options={OCCUPATION_OPTIONS} value={occupation} onChange={setOccupation} testIDPrefix="listing-occ" />
          {errors.occupation ? <Banner text={errors.occupation} /> : null}
        </Card>
        <Card>
          <View style={{ gap: space.md }}>
            <Field label="Pozisyon adı" value={title} onChangeText={setTitle} maxLength={60} placeholder="ör. Baş Muhabir" error={errors.title} testID="listing-title-input" />
            <Field label="Açıklama (isteğe bağlı)" value={description} onChangeText={setDescription} maxLength={1000} multiline placeholder="Görev tanımı, beklentiler" error={errors.description} testID="listing-description" />
            <Field
              label="Günlük maaş (ak)"
              value={salary}
              onChangeText={(v) => setSalary(v.replace(/\D/g, ''))}
              keyboardType="number-pad"
              placeholder={`1 – ${formatAkce(SALARY_MAX)}`}
              error={errors.dailySalary}
              testID="listing-salary-input"
            />
            <Field label="Kadro sayısı" value={openings} onChangeText={(v) => setOpenings(v.replace(/\D/g, ''))} keyboardType="number-pad" error={errors.openings} testID="listing-openings" />
            <Field
              label="Sözleşme süresi (gün)"
              value={duration}
              onChangeText={(v) => setDuration(v.replace(/\D/g, ''))}
              keyboardType="number-pad"
              placeholder="Boş bırakılırsa süresiz"
              hint={`En fazla ${CONTRACT_MAX_DAYS} gün`}
              error={errors.durationDays}
              testID="listing-duration"
            />
          </View>
        </Card>
        <Button title="İlanı yayınla" onPress={submit} loading={busy} testID="listing-submit" />
      </Screen>
    </KeyboardAvoidingView>
  )
}
