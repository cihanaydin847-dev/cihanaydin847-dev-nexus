import { Link } from 'expo-router'
import { useState } from 'react'
import { KeyboardAvoidingView, Platform, View } from 'react-native'
import { fieldErrors, loginSchema } from '@hanedan/shared'
import { Banner, Button, Field, Screen, T } from '@/components/ui'
import { AuthHeader } from '@/components/AuthHeader'
import { ApiError } from '@/lib/api'
import { useSession } from '@/lib/session'
import { colors, space } from '@/theme'

export default function Login() {
  const { login } = useSession()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit() {
    setFormError(null)
    const parsed = loginSchema.safeParse({ email, password })
    setErrors(parsed.success ? {} : fieldErrors(parsed.error))
    if (!parsed.success) return
    setBusy(true)
    try {
      await login(parsed.data)
    } catch (e) {
      setFormError(e instanceof ApiError ? e.message : 'Giriş yapılamadı.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen edges={['top', 'bottom']} testID="login-screen">
        <AuthHeader title="Giriş yap" subtitle="Hanedanına, hesabına ve dünyadaki yerine geri dön." />
        {formError ? <Banner text={formError} testID="form-error" /> : null}
        <View style={{ gap: space.lg }}>
          <Field label="E-posta" value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" autoComplete="email" textContentType="emailAddress" error={errors.email} placeholder="ornek@eposta.com" />
          <Field label="Şifre" value={password} onChangeText={setPassword} secure autoComplete="current-password" textContentType="password" error={errors.password} onSubmitEditing={submit} />
          <Button title="Giriş yap" onPress={submit} loading={busy} testID="login-submit" />
        </View>
        <T variant="caption" style={{ textAlign: 'center' }}>
          Hesabın yok mu?{' '}
          <Link href="/kayit" replace style={{ color: colors.gold }}>
            Vatandaş ol
          </Link>
        </T>
        <T variant="caption" style={{ textAlign: 'center' }}>
          Şifre sıfırlama e-posta altyapısı henüz kurulmadı; ileriki bir aşamada eklenecek.
        </T>
      </Screen>
    </KeyboardAvoidingView>
  )
}
