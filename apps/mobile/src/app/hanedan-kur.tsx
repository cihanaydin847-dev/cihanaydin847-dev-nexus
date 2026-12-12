import { router } from 'expo-router'
import { useEffect, useState } from 'react'
import { KeyboardAvoidingView, Platform, View } from 'react-native'
import { DYNASTY_FOUNDING_FEE, JOIN_POLICY_INFO, dynastyNameSchema, fieldErrors, foundDynastySchema, formatAkce, type AccountDto, type JoinPolicy, type MyDynastyDto } from '@hanedan/shared'
import { Choice, JOIN_POLICY_OPTIONS } from '@/components/Dynasty'
import { Emblem, EmblemPicker } from '@/components/Emblem'
import { Banner, Button, Card, Field, Row, Screen, SectionHeader, T } from '@/components/ui'
import { ApiError, api } from '@/lib/api'
import { useApi } from '@/lib/useApi'
import { useSession } from '@/lib/session'
import { colors, space } from '@/theme'

type Availability = { state: 'idle' | 'checking' | 'ok' | 'taken' | 'invalid'; text?: string }

export default function FoundDynasty() {
  const { reload: reloadSession } = useSession()
  const account = useApi<AccountDto>('/economy/account')
  const [name, setName] = useState('')
  const [emblem, setEmblem] = useState(0)
  const [motto, setMotto] = useState('')
  const [joinPolicy, setJoinPolicy] = useState<JoinPolicy>('APPLICATION')
  const [avail, setAvail] = useState<Availability>({ state: 'idle' })
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const n = name.trim()
    if (!n) return setAvail({ state: 'idle' })
    const local = dynastyNameSchema.safeParse(n)
    if (!local.success) return setAvail({ state: 'invalid', text: local.error.issues[0]?.message })
    setAvail({ state: 'checking' })
    const t = setTimeout(async () => {
      try {
        const r = await api.get<{ available: boolean; reason?: string }>(`/dynasties/name-available?name=${encodeURIComponent(n)}`)
        setAvail(r.available ? { state: 'ok', text: 'Bu ad kullanılabilir' } : { state: 'taken', text: r.reason })
      } catch {
        setAvail({ state: 'idle' })
      }
    }, 450)
    return () => clearTimeout(t)
  }, [name])

  const balance = account.data ? BigInt(account.data.balance) : null
  const affordable = balance === null || balance >= BigInt(DYNASTY_FOUNDING_FEE)

  async function submit() {
    setFormError(null)
    const parsed = foundDynastySchema.safeParse({ name, emblem, motto, joinPolicy })
    setErrors(parsed.success ? {} : fieldErrors(parsed.error))
    if (!parsed.success) return
    setBusy(true)
    try {
      await api.post<MyDynastyDto>('/dynasties', parsed.data)
      void reloadSession()
      router.back()
    } catch (e) {
      if (e instanceof ApiError && e.fields) setErrors(e.fields)
      if (e instanceof ApiError && (e.code === 'NAME_TAKEN' || e.code === 'NAME_RESERVED')) setErrors({ name: e.message })
      setFormError(e instanceof ApiError ? e.message : 'Hanedan kurulamadı.')
    } finally {
      setBusy(false)
    }
  }

  const nameMsg = errors.name ?? (avail.state === 'invalid' || avail.state === 'taken' ? avail.text : undefined)

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen edges={['bottom']} testID="found-dynasty-screen">
        <Card gold>
          <View style={{ flexDirection: 'row', gap: space.md, alignItems: 'center' }}>
            <Emblem index={emblem} size={60} />
            <View style={{ flex: 1, gap: 2 }}>
              <T variant="title" numberOfLines={2}>
                {name.trim().replace(/\s+/g, ' ') || 'Hanedan adı'}
              </T>
              {motto.trim() ? <T variant="caption" style={{ color: colors.goldBright, fontStyle: 'italic' }}>“{motto.trim()}”</T> : null}
            </View>
          </View>
        </Card>
        {formError ? <Banner text={formError} testID="found-error" /> : null}
        <Field
          label="Hanedan adı"
          value={name}
          onChangeText={setName}
          maxLength={32}
          autoCapitalize="words"
          placeholder="ör. Kara Şahinler"
          error={nameMsg}
          hint={avail.state === 'checking' ? 'Denetleniyor…' : avail.state === 'ok' ? avail.text : 'Ad sonradan değiştirilemez; dağılan hanedanların adları tarihte korunur.'}
          testID="dynasty-name-input"
        />
        <Field label="Slogan (isteğe bağlı)" value={motto} onChangeText={setMotto} maxLength={80} placeholder="ör. Birlik ve kudret" error={errors.motto} testID="dynasty-motto-input" />
        <SectionHeader title="Arma" />
        <EmblemPicker value={emblem} onChange={setEmblem} />
        <SectionHeader title="Katılım biçimi" />
        <Choice options={JOIN_POLICY_OPTIONS} value={joinPolicy} onChange={setJoinPolicy} testIDPrefix="policy" />
        <T variant="caption">{JOIN_POLICY_INFO[joinPolicy].text}</T>

        <Card>
          <Row label="Kuruluş harcı" value={formatAkce(DYNASTY_FOUNDING_FEE)} />
          <Row label="Bakiyen" value={account.data ? formatAkce(account.data.balance) : '…'} />
          <T variant="caption">Harç Hazine'ye ödenir ve para arzından çıkar. Hanedan kasası 0 ile açılır; üyeler bağış yaparak doldurur.</T>
        </Card>
        {!affordable ? <Banner text={`Bakiyen kuruluş harcını (${formatAkce(DYNASTY_FOUNDING_FEE)}) karşılamıyor.`} /> : null}
        <Button title={`Hanedanı kur · ${formatAkce(DYNASTY_FOUNDING_FEE)}`} onPress={submit} loading={busy} disabled={!affordable || avail.state === 'taken'} testID="submit-found" />
        <Button title="Vazgeç" variant="ghost" onPress={() => router.back()} />
      </Screen>
    </KeyboardAvoidingView>
  )
}
