import { router, useLocalSearchParams } from 'expo-router'
import { useEffect, useState } from 'react'
import { KeyboardAvoidingView, Platform, Switch, View } from 'react-native'
import { ARTICLE_CATEGORIES, ARTICLE_CATEGORY_INFO, articleSchema, detectPersonalData, type ArticleCategory, type ArticleDto } from '@hanedan/shared'
import { Choice } from '@/components/Dynasty'
import { Banner, Button, Card, Field, Loading, Screen, T } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { colors, space } from '@/theme'

/** Haber yaz / taslağı düzenle. ?outletId= yeni taslak, ?articleId= düzenleme. */
export default function WriteArticle() {
  const { outletId, articleId } = useLocalSearchParams<{ outletId?: string; articleId?: string }>()
  const [loading, setLoading] = useState(!!articleId)
  const [title, setTitle] = useState('')
  const [summary, setSummary] = useState('')
  const [body, setBody] = useState('')
  const [category, setCategory] = useState<ArticleCategory>('AGENDA')
  const [subscribersOnly, setSubscribersOnly] = useState(false)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!articleId) return
    api
      .get<ArticleDto>(`/media/articles/${articleId}`)
      .then((a) => {
        setTitle(a.title)
        setSummary(a.summary)
        setBody(a.body ?? '')
        setCategory(a.category)
        setSubscribersOnly(a.subscribersOnly)
      })
      .catch((e) => setError(errorMessage(e)))
      .finally(() => setLoading(false))
  }, [articleId])

  const warn = detectPersonalData(`${title}\n${summary}\n${body}`)

  async function save() {
    const r = articleSchema.safeParse({ title, summary, body, category, subscribersOnly })
    if (!r.success) return setErrors(Object.fromEntries(r.error.issues.map((i) => [String(i.path[0]), i.message])))
    setErrors({})
    setBusy(true)
    setError(null)
    try {
      const a = articleId ? await api.patch<ArticleDto>(`/media/articles/${articleId}`, r.data) : await api.post<ArticleDto>(`/media/outlets/${outletId}/articles`, r.data)
      router.replace(`/haber/${a.id}`)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  if (loading) return <Loading />
  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen edges={['bottom']} testID="write-article-screen">
        <Card>
          <View style={{ gap: space.md }}>
            <Field label="Başlık" value={title} onChangeText={setTitle} maxLength={120} error={errors.title} testID="article-title" />
            <Field label="Özet (isteğe bağlı)" value={summary} onChangeText={setSummary} maxLength={280} error={errors.summary} testID="article-summary" />
            <T variant="label">Kategori</T>
            <Choice options={ARTICLE_CATEGORIES.map((c) => ({ value: c, label: ARTICLE_CATEGORY_INFO[c] }))} value={category} onChange={setCategory} testIDPrefix="article-cat" />
            <Field label="Haber metni" value={body} onChangeText={setBody} maxLength={10_000} multiline error={errors.body} testID="article-body" />
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
              <Switch value={subscribersOnly} onValueChange={setSubscribersOnly} trackColor={{ true: colors.gold, false: colors.border }} testID="article-subscribers-only" />
              <T variant="body" style={{ flex: 1 }}>
                Yalnızca abonelere açık (kuruluş ücretli abonelik alıyorsa)
              </T>
            </View>
          </View>
        </Card>
        {warn ? <Banner text={`Metin bir ${warn} içeriyor gibi görünüyor. Gerçek kişilere ait kişisel veriler yayımlanamaz; sunucu bu içeriği reddeder.`} testID="article-personal-warning" /> : null}
        <T variant="caption">Kaydedince taslak oluşur. Taslağı haber sayfasından editör onayına gönderebilir (yazar) ya da doğrudan yayımlayabilirsin (editör / sahip). Gerçek kişileri hedef alan taciz ve hukuka aykırı içerik yasaktır; şikâyet edilen içerik moderasyona düşer.</T>
        {error ? <Banner text={error} testID="article-error" /> : null}
        <Button title={articleId ? 'Taslağı kaydet' : 'Taslak oluştur'} onPress={save} loading={busy} testID="article-save" />
      </Screen>
    </KeyboardAvoidingView>
  )
}
