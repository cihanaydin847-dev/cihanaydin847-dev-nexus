import { router, useLocalSearchParams } from 'expo-router'
import { useState } from 'react'
import { View } from 'react-native'
import { CAPACITY_PER_EMPLOYEE, MAX_MANAGERS, MAX_PRODUCTS, formatAkce, productSchema, type CompanyDto, type ProductDto } from '@hanedan/shared'
import { NavRow } from '@/components/Dynasty'
import { Badge, Banner, Button, Card, Divider, ErrorState, Field, Loading, Row, Screen, SectionHeader, T } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { confirm } from '@/lib/confirm'
import { parseAmount } from '@/lib/format'
import { useApi } from '@/lib/useApi'
import { space } from '@/theme'

export default function ManageCompany() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { data: c, error, loading, refreshing, reload, setData } = useApi<CompanyDto>(`/companies/${id}`)
  if (loading && !c) return <Loading />
  if (error && !c) return <ErrorState message={error} onRetry={reload} />
  if (!c) return null
  if (!c.viewer.canManage) return <ErrorState message="Bu şirketi yönetme yetkin yok." onRetry={reload} />
  const isCeo = c.viewer.role === 'CEO'

  return (
    <Screen edges={['bottom']} testID="manage-company-screen" refreshing={refreshing} onRefresh={reload}>
      <T variant="title" style={{ fontSize: 20 }}>
        {c.name}
      </T>
      <Card>
        <NavRow icon="account-plus-outline" title="Çalışan al" text={`İş ilanı aç; her çalışan günlük satış kapasitesini ${CAPACITY_PER_EMPLOYEE} artırır`} onPress={() => router.push({ pathname: '/ilan-olustur', params: { employerId: c.id } })} testID="company-hire" />
        <Divider />
        <NavRow icon="account-tie-outline" title="İşveren paneli" text={`${c.employees} çalışan · ilanlar ve başvurular`} onPress={() => router.push('/isveren')} testID="company-employer-panel" />
        <Divider />
        <NavRow icon="file-sign" title="Şirket adına sözleşme teklif et" text="Tedarik, hizmet, iş birliği" onPress={() => router.push({ pathname: '/sozlesme-yeni', params: { asCompanyId: c.id } })} testID="company-new-contract" />
      </Card>

      <SectionHeader title="Ürün ve hizmetler" />
      <View style={{ gap: space.sm }}>
        {c.products.map((p) => (
          <ProductAdmin key={p.id} p={p} onChange={setData} />
        ))}
        <NewProduct companyId={c.id} disabled={c.products.filter((p) => p.active).length >= MAX_PRODUCTS} onDone={setData} />
      </View>

      <SectionHeader title="Yöneticiler" />
      <Managers c={c} isCeo={isCeo} onChange={setData} />

      <SectionHeader title="Tanıtım" />
      <Description c={c} onChange={setData} />
    </Screen>
  )
}

function ProductAdmin({ p, onChange }: { p: ProductDto; onChange: (c: CompanyDto) => void }) {
  const [price, setPrice] = useState(p.price)
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  async function save(body: { price?: number; active?: boolean }, what: string) {
    setBusy(what)
    setErr(null)
    try {
      onChange(await api.patch<CompanyDto>(`/companies/products/${p.id}`, body))
    } catch (e) {
      setErr(errorMessage(e))
    } finally {
      setBusy(null)
    }
  }
  return (
    <Card testID="product-admin">
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <T variant="heading">{p.name}</T>
        <Badge text={p.active ? 'Satışta' : 'Satışta değil'} tone={p.active ? 'success' : 'muted'} />
      </View>
      <T variant="caption">
        {formatAkce(p.price)} / {p.unit} · toplam {p.totalSold} satıldı
      </T>
      <View style={{ flexDirection: 'row', gap: space.sm, alignItems: 'flex-end' }}>
        <View style={{ flex: 1 }}>
          <Field label="Fiyat (ak)" value={price} onChangeText={(v) => setPrice(v.replace(/[^\d.]/g, ''))} keyboardType="number-pad" />
        </View>
        <Button title="Kaydet" variant="outline" onPress={() => save({ price: parseAmount(price) ?? -1 }, 'price')} loading={busy === 'price'} style={{ flex: 1 }} />
      </View>
      {err ? <Banner text={err} /> : null}
      <Button title={p.active ? 'Satıştan kaldır' : 'Yeniden satışa çıkar'} variant="ghost" onPress={() => save({ active: !p.active }, 'active')} loading={busy === 'active'} />
    </Card>
  )
}

function NewProduct({ companyId, disabled, onDone }: { companyId: string; disabled: boolean; onDone: (c: CompanyDto) => void }) {
  const [show, setShow] = useState(false)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [unit, setUnit] = useState('adet')
  const [price, setPrice] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  if (disabled) return <T variant="caption">Satıştaki ürün sınırına ({MAX_PRODUCTS}) ulaşıldı.</T>
  if (!show) return <Button title="Ürün / hizmet ekle" icon="plus" variant="outline" onPress={() => setShow(true)} testID="new-product" />
  async function submit() {
    const r = productSchema.safeParse({ name, description, unit, price: parseAmount(price) ?? -1 })
    if (!r.success) return setErrors(Object.fromEntries(r.error.issues.map((i) => [String(i.path[0]), i.message])))
    setErrors({})
    setBusy(true)
    setErr(null)
    try {
      onDone(await api.post<CompanyDto>(`/companies/${companyId}/products`, r.data))
      setShow(false)
      setName('')
      setDescription('')
      setPrice('')
    } catch (e) {
      setErr(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Card testID="product-form">
      <View style={{ gap: space.md }}>
        <Field label="Ad" value={name} onChangeText={setName} maxLength={60} placeholder="ör. Kereste" error={errors.name} testID="product-name" />
        <Field label="Açıklama (isteğe bağlı)" value={description} onChangeText={setDescription} maxLength={280} error={errors.description} testID="product-description" />
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          <View style={{ flex: 1 }}>
            <Field label="Birim" value={unit} onChangeText={setUnit} maxLength={20} error={errors.unit} testID="product-unit" />
          </View>
          <View style={{ flex: 1 }}>
            <Field label="Fiyat (ak)" value={price} onChangeText={(v) => setPrice(v.replace(/[^\d.]/g, ''))} keyboardType="number-pad" error={errors.price} testID="product-price-input" />
          </View>
        </View>
        {err ? <Banner text={err} /> : null}
        <Button title="Satışa çıkar" onPress={submit} loading={busy} testID="product-submit" />
      </View>
    </Card>
  )
}

function Managers({ c, isCeo, onChange }: { c: CompanyDto; isCeo: boolean; onChange: (c: CompanyDto) => void }) {
  const [username, setUsername] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  async function add() {
    setBusy('add')
    setErr(null)
    try {
      onChange(await api.post<CompanyDto>(`/companies/${c.id}/managers`, { username: username.trim() }))
      setUsername('')
    } catch (e) {
      setErr(errorMessage(e))
    } finally {
      setBusy(null)
    }
  }
  async function remove(playerId: string, name: string, self: boolean) {
    if (!(await confirm(self ? 'Yöneticilikten ayrıl' : 'Yöneticiyi görevden al', self ? `${c.name} yöneticiliğinden ayrılacaksın.` : `${name} görevden alınacak.`, self ? 'Ayrıl' : 'Görevden al'))) return
    setBusy(playerId)
    setErr(null)
    try {
      const d = await api.del<CompanyDto>(`/companies/${c.id}/managers/${playerId}`)
      if (self) router.back()
      else onChange(d)
    } catch (e) {
      setErr(errorMessage(e))
    } finally {
      setBusy(null)
    }
  }
  return (
    <Card testID="managers-card">
      <Row label="Genel müdür" value={c.ceo?.username ?? '—'} />
      {c.managers.map((m) => (
        <View key={m.id} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <T variant="body">{m.username} · Yönetici</T>
          {isCeo || c.viewer.role === 'MANAGER' ? (
            <Button title={isCeo ? 'Görevden al' : 'Ayrıl'} variant="ghost" onPress={() => remove(m.id, m.username, !isCeo)} loading={busy === m.id} />
          ) : null}
        </View>
      ))}
      {isCeo && c.managers.length < MAX_MANAGERS ? (
        <View style={{ gap: space.sm }}>
          <Field label={`Yönetici ata (en fazla ${MAX_MANAGERS})`} value={username} onChangeText={setUsername} autoCapitalize="none" placeholder="Oyuncu adı" testID="manager-username" />
          <Button title="Ata" variant="outline" onPress={add} loading={busy === 'add'} disabled={username.trim().length < 3} testID="manager-add" />
        </View>
      ) : null}
      <T variant="caption">Yöneticiler ürünleri, çalışan alımını ve sözleşmeleri yönetebilir; yönetici atamayı yalnızca genel müdür yapar. Genel müdürü ortaklar kurulu atar.</T>
      {err ? <Banner text={err} /> : null}
    </Card>
  )
}

function Description({ c, onChange }: { c: CompanyDto; onChange: (c: CompanyDto) => void }) {
  const [text, setText] = useState(c.description)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  async function save() {
    setBusy(true)
    setMsg(null)
    try {
      onChange(await api.patch<CompanyDto>(`/companies/${c.id}`, { description: text }))
      setMsg('Kaydedildi.')
    } catch (e) {
      setMsg(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Card>
      <Field label="Şirket tanıtımı" value={text} onChangeText={setText} maxLength={500} multiline testID="company-description-edit" />
      {msg ? <T variant="caption">{msg}</T> : null}
      <Button title="Kaydet" variant="outline" onPress={save} loading={busy} />
    </Card>
  )
}
