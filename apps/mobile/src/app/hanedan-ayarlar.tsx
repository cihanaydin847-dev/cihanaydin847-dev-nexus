import { router } from 'expo-router'
import { useEffect, useState } from 'react'
import { KeyboardAvoidingView, Platform } from 'react-native'
import { DYNASTY_PERMISSION_INFO, DYNASTY_ROLE_PERMISSIONS, DYNASTY_ROLES, JOIN_POLICY_INFO, fieldErrors, updateDynastySchema, type JoinPolicy, type MyDynastyDto } from '@hanedan/shared'
import { Choice, JOIN_POLICY_OPTIONS, roleName } from '@/components/Dynasty'
import { EmblemPicker } from '@/components/Emblem'
import { Banner, Button, Card, ErrorState, Field, Loading, Screen, SectionHeader, T } from '@/components/ui'
import { ApiError, api, errorMessage } from '@/lib/api'
import { useApi } from '@/lib/useApi'
import { colors } from '@/theme'

export default function DynastySettings() {
  const { data, error, loading, reload } = useApi<MyDynastyDto>('/dynasties/mine')
  const d = data?.dynasty
  const perms = data?.membership?.permissions ?? []
  const canProfile = perms.includes('EDIT_PROFILE')
  const canCharter = perms.includes('EDIT_CHARTER')

  const [emblem, setEmblem] = useState(0)
  const [motto, setMotto] = useState('')
  const [description, setDescription] = useState('')
  const [charter, setCharter] = useState('')
  const [joinPolicy, setJoinPolicy] = useState<JoinPolicy>('APPLICATION')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [msg, setMsg] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!d) return
    setEmblem(d.emblem)
    setMotto(d.motto)
    setDescription(d.description)
    setCharter(d.charter)
    setJoinPolicy(d.joinPolicy)
  }, [d?.id, d?.emblem, d?.motto, d?.description, d?.charter, d?.joinPolicy])

  if (loading && !data) return <Loading />
  if (error && !data) return <ErrorState message={error} onRetry={reload} />
  if (!d) {
    return (
      <Screen edges={['bottom']}>
        <Banner tone="info" text="Bir hanedanın üyesi değilsin." />
        <Button title="Geri dön" variant="ghost" onPress={() => router.back()} />
      </Screen>
    )
  }

  const changes: Record<string, unknown> = {}
  if (canProfile) {
    if (emblem !== d.emblem) changes.emblem = emblem
    if (motto.trim() !== d.motto) changes.motto = motto
    if (description.trim() !== d.description) changes.description = description
    if (joinPolicy !== d.joinPolicy) changes.joinPolicy = joinPolicy
  }
  if (canCharter && charter.trim() !== d.charter) changes.charter = charter
  const dirty = Object.keys(changes).length > 0

  async function save() {
    setMsg(null)
    const parsed = updateDynastySchema.safeParse(changes)
    setErrors(parsed.success ? {} : fieldErrors(parsed.error))
    if (!parsed.success) return
    setBusy(true)
    try {
      await api.patch(`/dynasties/${d!.id}`, parsed.data)
      setMsg({ tone: 'success', text: 'Kaydedildi.' })
      void reload()
    } catch (e) {
      if (e instanceof ApiError && e.fields) setErrors(e.fields)
      setMsg({ tone: 'danger', text: errorMessage(e) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen edges={['bottom']} testID="settings-screen">
        {msg ? <Banner tone={msg.tone} text={msg.text} testID="settings-msg" /> : null}
        {!canProfile && !canCharter ? <Banner tone="info" text="Bu bilgileri yalnızca Reis, Konsül ve (tanıtım için) Medya Bakanı düzenleyebilir." /> : null}

        <SectionHeader title="Tanıtım" />
        {canProfile ? (
          <>
            <EmblemPicker value={emblem} onChange={setEmblem} />
            <Field label="Slogan" value={motto} onChangeText={setMotto} maxLength={80} error={errors.motto} testID="settings-motto" />
            <Field label="Tanıtım metni" value={description} onChangeText={setDescription} maxLength={500} multiline error={errors.description} hint={`${description.length}/500`} testID="settings-description" />
            <T variant="label">Katılım biçimi</T>
            <Choice options={JOIN_POLICY_OPTIONS} value={joinPolicy} onChange={setJoinPolicy} testIDPrefix="settings-policy" />
            <T variant="caption">{JOIN_POLICY_INFO[joinPolicy].text}</T>
          </>
        ) : (
          <Card>
            <T variant="body" style={{ color: colors.textSecondary }}>{d.description || 'Tanıtım metni yok.'}</T>
            <T variant="caption">Katılım: {JOIN_POLICY_INFO[d.joinPolicy].name}</T>
          </Card>
        )}

        <SectionHeader title="İç yönetmelik" />
        {canCharter ? (
          <Field
            label="Yönetmelik"
            value={charter}
            onChangeText={setCharter}
            maxLength={2000}
            multiline
            placeholder="Hanedanın kuralları: kasa, görevler, davranış…"
            error={errors.charter}
            hint={`${charter.length}/2000 · Herkese açıktır.`}
            style={{ minHeight: 140, textAlignVertical: 'top', color: colors.text, fontSize: 15, paddingVertical: 12, flex: 1 }}
            testID="settings-charter"
          />
        ) : (
          <Card>
            <T variant="body" style={{ fontSize: 14 }}>{d.charter || 'Henüz yönetmelik yazılmadı.'}</T>
          </Card>
        )}

        {canProfile || canCharter ? <Button title="Kaydet" onPress={save} loading={busy} disabled={!dirty} testID="settings-save" /> : null}

        <SectionHeader title="Görev yetkileri" />
        <Card>
          {DYNASTY_ROLES.map((r) => (
            <T key={r} variant="caption" style={{ color: colors.textSecondary }}>
              <T variant="caption" style={{ color: colors.goldBright }}>{roleName(r)}: </T>
              {DYNASTY_ROLE_PERMISSIONS[r].length ? DYNASTY_ROLE_PERMISSIONS[r].map((p) => DYNASTY_PERMISSION_INFO[p]).join(', ') : 'Kasaya bağış, hanedan bilgilerini görme'}
            </T>
          ))}
        </Card>
      </Screen>
    </KeyboardAvoidingView>
  )
}
