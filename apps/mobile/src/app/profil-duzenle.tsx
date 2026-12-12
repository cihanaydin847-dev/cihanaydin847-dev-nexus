import { router } from 'expo-router'
import { useState } from 'react'
import { KeyboardAvoidingView, Platform, View } from 'react-native'
import { updateProfileSchema, fieldErrors, type PlayerProfileDto } from '@hanedan/shared'
import { EmblemPicker } from '@/components/Emblem'
import { Banner, Button, Field, Screen, SectionHeader } from '@/components/ui'
import { ApiError, api } from '@/lib/api'
import { useSession } from '@/lib/session'
import { colors, space } from '@/theme'

export default function EditProfile() {
  const { profile, setProfile } = useSession()
  const [avatar, setAvatar] = useState(profile?.avatar ?? 0)
  const [bio, setBio] = useState(profile?.bio ?? '')
  const [error, setError] = useState<string | null>(null)
  const [fieldErr, setFieldErr] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  if (!profile) return null
  const dirty = avatar !== profile.avatar || bio.trim() !== profile.bio

  async function save() {
    const parsed = updateProfileSchema.safeParse({ avatar, bio })
    if (!parsed.success) return setFieldErr(fieldErrors(parsed.error))
    setBusy(true)
    setError(null)
    try {
      const p = await api.patch<PlayerProfileDto>('/players/me', parsed.data)
      setProfile(p)
      router.back()
    } catch (e) {
      if (e instanceof ApiError && e.fields) setFieldErr(e.fields)
      setError(e instanceof ApiError ? e.message : 'Kaydedilemedi.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen edges={['bottom']} testID="edit-profile-screen">
        {error ? <Banner text={error} /> : null}
        <SectionHeader title="Arma" />
        <EmblemPicker value={avatar} onChange={setAvatar} />
        <Field
          label="Biyografi"
          value={bio}
          onChangeText={setBio}
          multiline
          maxLength={280}
          placeholder="Kim olduğunu ve hedeflerini anlat."
          style={{ minHeight: 100, textAlignVertical: 'top', color: colors.text, fontSize: 16, paddingVertical: 12, flex: 1 }}
          error={fieldErr.bio}
          hint={`${bio.length}/280 · Oyuncu adı sonradan değiştirilemez.`}
          testID="bio-input"
        />
        <View style={{ gap: space.md }}>
          <Button title="Kaydet" onPress={save} loading={busy} disabled={!dirty} testID="save-profile" />
          <Button title="Vazgeç" variant="ghost" onPress={() => router.back()} />
        </View>
      </Screen>
    </KeyboardAvoidingView>
  )
}
