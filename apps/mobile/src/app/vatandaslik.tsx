import { useEffect, useState } from 'react'
import { KeyboardAvoidingView, Platform, View } from 'react-native'
import { STARTING_GRANT, createCitizenSchema, fieldErrors, formatAkce, usernameSchema, type MeDto } from '@hanedan/shared'
import { Banner, Button, Card, Field, Icon, Screen, SectionHeader, T } from '@/components/ui'
import { Emblem, EmblemPicker } from '@/components/Emblem'
import { ApiError, api } from '@/lib/api'
import { useSession } from '@/lib/session'
import { colors, space } from '@/theme'

type Availability = { state: 'idle' | 'checking' | 'ok' | 'taken' | 'invalid'; text?: string }

export default function Citizenship() {
  const { setProfile, logout, user } = useSession()
  const [username, setUsername] = useState('')
  const [avatar, setAvatar] = useState(0)
  const [bio, setBio] = useState('')
  const [avail, setAvail] = useState<Availability>({ state: 'idle' })
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  // Oyuncu adı uygunluğunu yazarken (gecikmeli) denetle
  useEffect(() => {
    const name = username.trim()
    if (!name) return setAvail({ state: 'idle' })
    const local = usernameSchema.safeParse(name)
    if (!local.success) return setAvail({ state: 'invalid', text: local.error.issues[0]?.message })
    setAvail({ state: 'checking' })
    const t = setTimeout(async () => {
      try {
        const r = await api.get<{ available: boolean; reason?: string }>(`/players/username-available?username=${encodeURIComponent(name)}`)
        setAvail(r.available ? { state: 'ok', text: 'Bu ad kullanılabilir' } : { state: 'taken', text: r.reason })
      } catch {
        setAvail({ state: 'idle' })
      }
    }, 450)
    return () => clearTimeout(t)
  }, [username])

  async function submit() {
    setFormError(null)
    const parsed = createCitizenSchema.safeParse({ username, avatar, bio })
    setErrors(parsed.success ? {} : fieldErrors(parsed.error))
    if (!parsed.success) return
    setBusy(true)
    try {
      const me = await api.post<MeDto>('/players/citizenship', parsed.data)
      if (me.profile) setProfile(me.profile)
    } catch (e) {
      if (e instanceof ApiError && e.fields) setErrors(e.fields)
      if (e instanceof ApiError && (e.code === 'USERNAME_TAKEN' || e.code === 'USERNAME_RESERVED')) setErrors({ username: e.message })
      setFormError(e instanceof ApiError ? e.message : 'Başvuru tamamlanamadı.')
    } finally {
      setBusy(false)
    }
  }

  const usernameMsg = errors.username ?? (avail.state === 'invalid' || avail.state === 'taken' ? avail.text : undefined)

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen edges={['top', 'bottom']} testID="citizenship-screen">
        <View style={{ gap: space.sm, paddingTop: space.md }}>
          <T variant="label" style={{ color: colors.gold, letterSpacing: 1.5 }}>
            VATANDAŞLIK BAŞVURUSU
          </T>
          <T variant="title">Dünyaya adım at</T>
          <T variant="body" style={{ color: colors.textSecondary }}>
            Her oyuncu sıradan, özgür ve eşit bir vatandaş olarak başlar. Hanedan, şirket ya da makam verilmez; hepsini kendi kararlarınla kazanacaksın.
          </T>
        </View>

        <Card gold>
          <View style={{ flexDirection: 'row', gap: space.md, alignItems: 'center' }}>
            <Emblem index={avatar} size={60} />
            <View style={{ flex: 1, gap: 2 }}>
              <T variant="heading" numberOfLines={1}>
                {username.trim() || 'Oyuncu adın'}
              </T>
              <T variant="caption">Vatandaş · {user?.email}</T>
            </View>
          </View>
          <View style={{ flexDirection: 'row', gap: space.sm, alignItems: 'center' }}>
            <Icon name="cash-multiple" size={18} color={colors.gold} />
            <T variant="body" style={{ fontSize: 14, color: colors.textSecondary, flex: 1 }}>
              Başlangıç sermayesi: <T variant="body" style={{ fontSize: 14, color: colors.goldBright }}>{formatAkce(STARTING_GRANT)}</T> — her vatandaş için aynı.
            </T>
          </View>
        </Card>

        {formError ? <Banner text={formError} testID="form-error" /> : null}

        <Field
          label="Oyuncu adı"
          value={username}
          onChangeText={setUsername}
          autoCapitalize="none"
          maxLength={20}
          placeholder="ör. Kara_Murat"
          error={usernameMsg}
          hint={avail.state === 'checking' ? 'Denetleniyor…' : avail.state === 'ok' ? avail.text : '3-20 karakter; harf, rakam ve _ kullanılabilir. Sonradan değiştirilemez.'}
          testID="username-input"
        />

        <View style={{ gap: space.md }}>
          <SectionHeader title="Armanı seç" />
          <EmblemPicker value={avatar} onChange={setAvatar} />
          <T variant="caption" style={{ textAlign: 'center' }}>
            Profil fotoğrafı yükleme ileriki bir aşamada eklenecek; armanı istediğin zaman değiştirebilirsin.
          </T>
        </View>

        <Field
          label="Kısa biyografi (isteğe bağlı)"
          value={bio}
          onChangeText={setBio}
          multiline
          maxLength={280}
          placeholder="Kim olduğunu ve hedeflerini birkaç cümleyle anlat."
          style={{ minHeight: 84, textAlignVertical: 'top', color: colors.text, fontSize: 16, paddingVertical: 12, flex: 1 }}
          error={errors.bio}
          hint={`${bio.length}/280`}
        />

        <Button title="Vatandaşlığı onayla" icon="check-circle" onPress={submit} loading={busy} disabled={avail.state === 'taken' || avail.state === 'invalid'} testID="citizen-submit" />
        <Button title="Çıkış yap" variant="ghost" onPress={() => void logout()} />
      </Screen>
    </KeyboardAvoidingView>
  )
}
