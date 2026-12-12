import { Link } from 'expo-router'
import { useState } from 'react'
import { KeyboardAvoidingView, Platform, View } from 'react-native'
import { fieldErrors, registerSchema } from '@hanedan/shared'
import { Banner, Button, Field, Screen, T } from '@/components/ui'
import { AuthHeader } from '@/components/AuthHeader'
import { ApiError } from '@/lib/api'
import { useSession } from '@/lib/session'
import { colors, space } from '@/theme'

export default function Register() {
  const { register } = useSession()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [repeat, setRepeat] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit() {
    setFormError(null)
    const parsed = registerSchema.safeParse({ email, password })
    const errs = parsed.success ? {} : fieldErrors(parsed.error)
    if (password && repeat !== password) errs.repeat = 'Şifreler eşleşmiyor'
    setErrors(errs)
    if (!parsed.success || errs.repeat) return
    setBusy(true)
    try {
      await register(parsed.data)
    } catch (e) {
      if (e instanceof ApiError && e.fields) setErrors(e.fields)
      setFormError(e instanceof ApiError ? e.message : 'Kayıt tamamlanamadı.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen edges={['top', 'bottom']} testID="register-screen">
        <AuthHeader title="Hesap oluştur" subtitle="Dünyaya adım atmak için önce bir hesap aç. Ardından vatandaşlık başvurunu yapacaksın." />
        {formError ? <Banner text={formError} testID="form-error" /> : null}
        <View style={{ gap: space.lg }}>
          <Field label="E-posta" value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" autoComplete="email" textContentType="emailAddress" error={errors.email} placeholder="ornek@eposta.com" />
          <Field label="Şifre" value={password} onChangeText={setPassword} secure autoComplete="new-password" textContentType="newPassword" error={errors.password} hint="En az 8 karakter; en az bir harf ve bir rakam." />
          <Field label="Şifre (tekrar)" value={repeat} onChangeText={setRepeat} secure autoComplete="new-password" error={errors.repeat} onSubmitEditing={submit} />
          <Button title="Hesap oluştur" onPress={submit} loading={busy} testID="register-submit" />
        </View>
        <T variant="caption" style={{ textAlign: 'center' }}>
          Zaten hesabın var mı?{' '}
          <Link href="/giris" replace style={{ color: colors.gold }}>
            Giriş yap
          </Link>
        </T>
      </Screen>
    </KeyboardAvoidingView>
  )
}
