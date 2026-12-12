import { router } from 'expo-router'
import { useState } from 'react'
import { Pressable, View } from 'react-native'
import { LOAN_MAX_RATE_BPS, MINISTRIES, OFFICE_INFO, formatAkce, formatRate, officeReportSchema, type GovernmentDto, type MinistryOffice, type Office } from '@hanedan/shared'
import { OfficeRow, PlayerLink } from '@/components/Politics'
import { Choice, NavRow } from '@/components/Dynasty'
import { Badge, Banner, Button, Card, Divider, ErrorState, Field, Icon, Loading, Row, Screen, SectionHeader, T, type IconName } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { confirm } from '@/lib/confirm'
import { formatRelative, parsePercent } from '@/lib/format'
import { useRealtimeEvent } from '@/lib/realtime'
import { useApi, useRefreshOnFocus } from '@/lib/useApi'
import { useSession } from '@/lib/session'
import { colors, space } from '@/theme'

export default function Government() {
  const gov = useApi<GovernmentDto>('/politics/government')
  const { reload: reloadSession } = useSession()
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [appointOffice, setAppointOffice] = useState<MinistryOffice>('MINISTER_ECONOMY')
  const [appointName, setAppointName] = useState('')
  const [rate, setRate] = useState('')
  const [repTitle, setRepTitle] = useState('')
  const [repBody, setRepBody] = useState('')
  const [openReport, setOpenReport] = useState<string | null>(null)
  useRefreshOnFocus(gov.reload, !!gov.data)
  useRealtimeEvent('law:updated', () => void gov.reload())
  useRealtimeEvent('election:result', () => void gov.reload())

  if (gov.loading && !gov.data) return <Loading />
  if (gov.error && !gov.data) return <ErrorState message={gov.error} onRetry={gov.reload} />
  const g = gov.data!
  const mine = g.viewer.offices
  const isPm = mine.includes('PRIME_MINISTER')
  const isCbg = mine.includes('CENTRAL_BANK_GOVERNOR')
  const executive = mine.filter((o) => o !== 'MP')

  async function run(name: string, fn: () => Promise<GovernmentDto>, ok: string) {
    setBusy(name)
    setMsg(null)
    try {
      gov.setData(await fn())
      setMsg({ ok: true, text: ok })
      void reloadSession()
    } catch (e) {
      setMsg({ ok: false, text: errorMessage(e) })
    } finally {
      setBusy(null)
    }
  }

  async function resign(o: Office) {
    const extra = o === 'PRIME_MINISTER' ? ' Hükümet Başkanı istifa ederse bütün bakanlar da görevden düşer.' : ''
    if (!(await confirm('İstifa et', `${OFFICE_INFO[o].name} görevinden istifa edeceksin. Makam boş kalır.${extra}`, 'İstifa et'))) return
    await run(`resign-${o}`, () => api.post<GovernmentDto>(`/politics/offices/${o}/resign`), 'İstifan kabul edildi.')
  }

  async function report() {
    const parsed = officeReportSchema.safeParse({ title: repTitle, body: repBody })
    if (!parsed.success) return setMsg({ ok: false, text: parsed.error.issues[0]?.message ?? 'Raporu kontrol edin.' })
    await run('report', () => api.post<GovernmentDto>('/politics/reports', parsed.data), 'Rapor yayımlandı.')
    setRepTitle('')
    setRepBody('')
  }

  return (
    <Screen edges={['bottom']} testID="government-screen" refreshing={gov.refreshing} onRefresh={() => void gov.reload()}>
      {msg ? <Banner tone={msg.ok ? 'success' : 'danger'} text={msg.text} testID={msg.ok ? 'gov-ok' : 'gov-error'} /> : null}

      <Card gold>
        <T variant="title">Devlet</T>
        <T variant="caption">Yetkiler dağıtılmıştır: Meclis kanun yapar ve hükümeti denetler, Hükümet Başkanı bakanları atar, bakanlar yalnızca Meclisin verdiği bütçeyi harcar, Merkez Bankası faiz tavanını belirler ama para basamaz.</T>
        <Divider />
        <Row label="Devlet hazinesi" value={formatAkce(g.treasury)} testID="gov-treasury" />
        <Row label="Transfer vergisi" value={formatRate(g.tax.transferTaxBps)} />
        <Row label="Gelir vergisi" value={formatRate(g.tax.incomeTaxBps)} />
        <Row label="Kredi faiz tavanı" value={formatRate(g.tax.maxLoanRateBps)} testID="gov-rate-cap" />
      </Card>

      <SectionHeader title="Makamlar" />
      <Card testID="gov-offices">
        {g.offices.map((o, i) => (
          <View key={o.office}>
            {i > 0 ? <Divider /> : null}
            <OfficeRow o={o} />
          </View>
        ))}
        {g.later.map((l) => (
          <View key={l.name}>
            <Divider />
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: 8, opacity: 0.6 }}>
              <Icon name={l.icon as IconName} size={18} color={colors.textMuted} />
              <T variant="heading" style={{ flex: 1 }}>
                {l.name}
              </T>
              <Badge text={`Aşama ${l.phase} ile`} tone="muted" />
            </View>
          </View>
        ))}
      </Card>

      {executive.length ? (
        <>
          <SectionHeader title="Görevlerin" />
          <Card testID="my-offices-card">
            {executive.map((o) => (
              <View key={o} style={{ gap: 4 }}>
                <T variant="heading">{OFFICE_INFO[o].name}</T>
                {OFFICE_INFO[o].powers.map((p) => (
                  <T key={p} variant="caption">
                    • {p}
                  </T>
                ))}
                <Button title="İstifa et" variant="ghost" onPress={() => resign(o)} loading={busy === `resign-${o}`} testID={`resign-${o}`} />
              </View>
            ))}
          </Card>
        </>
      ) : null}

      {isPm ? (
        <>
          <SectionHeader title="Bakan ata (Hükümet Başkanı)" />
          <Card testID="appoint-card">
            <Choice options={MINISTRIES.map((m) => ({ value: m, label: OFFICE_INFO[m].name }))} value={appointOffice} onChange={setAppointOffice} testIDPrefix="appoint-office" />
            <Field label="Oyuncu adı" value={appointName} onChangeText={setAppointName} autoCapitalize="none" hint="Başka bir yürütme makamında olmayan herhangi bir vatandaş. Makam doluysa önceki bakan görevden alınır." testID="appoint-name" />
            <Button title="Ata" onPress={() => run('appoint', () => api.post<GovernmentDto>('/politics/government/appoint', { office: appointOffice, username: appointName }), 'Bakan atandı.')} loading={busy === 'appoint'} testID="appoint-submit" />
            {g.offices.find((o) => o.office === appointOffice)?.holder ? (
              <Button
                title={`${OFFICE_INFO[appointOffice].name} görevden al`}
                variant="danger"
                onPress={async () => {
                  if (await confirm('Görevden al', `${OFFICE_INFO[appointOffice].name} boşaltılacak.`, 'Görevden al')) await run('dismiss', () => api.post<GovernmentDto>(`/politics/government/dismiss/${appointOffice}`), 'Bakan görevden alındı.')
                }}
                loading={busy === 'dismiss'}
                testID="dismiss-submit"
              />
            ) : null}
          </Card>
        </>
      ) : null}

      {isCbg ? (
        <>
          <SectionHeader title="Faiz tavanı (Merkez Bankası)" />
          <Card testID="rate-cap-card">
            <T variant="caption">Oyuncular arası kredilerde teklif edilebilecek en yüksek faiz. Merkez Bankası para basamaz, hesaplara müdahale edemez. Mevcut krediler etkilenmez.</T>
            <Field label={`Yeni tavan (%, en fazla ${LOAN_MAX_RATE_BPS / 100})`} value={rate} onChangeText={setRate} keyboardType="decimal-pad" testID="rate-cap-input" />
            <Button
              title="Tavanı belirle"
              onPress={() => {
                const bps = parsePercent(rate)
                if (bps === null) return setMsg({ ok: false, text: 'Oranı yüzde olarak girin (ör. 15).' })
                void run('rate', () => api.post<GovernmentDto>('/politics/central-bank/rate-cap', { maxLoanRateBps: bps }), `Faiz tavanı ${formatRate(bps)} oldu.`)
              }}
              loading={busy === 'rate'}
              testID="rate-cap-submit"
            />
          </Card>
        </>
      ) : null}

      <SectionHeader title="Bütçeler" />
      <Card testID="gov-budgets">
        <T variant="caption">Bütçelere para yalnızca Meclisin kabul ettiği bütçe kanunuyla hazineden aktarılır.</T>
        {g.budgets.map((b) => (
          <NavRow
            key={b.holder}
            icon={OFFICE_INFO[b.holder].icon as IconName}
            title={OFFICE_INFO[b.holder].name}
            text={`${formatAkce(b.balance)}${b.reserved !== '0' ? ` · ${formatAkce(b.reserved)} ihalelere ayrılmış` : ''} · ${b.officeHolder ? b.officeHolder.username : 'makam boş'}`}
            onPress={() => router.push(`/butce/${b.holder}`)}
            testID={`budget-${b.holder}`}
          />
        ))}
      </Card>

      {executive.length ? (
        <>
          <SectionHeader title="Rapor yayımla" />
          <Card testID="report-form">
            <Field label="Başlık" value={repTitle} onChangeText={setRepTitle} maxLength={120} testID="report-title" />
            <Field label="Rapor" value={repBody} onChangeText={setRepBody} maxLength={3000} multiline testID="report-body" />
            <Button title="Yayımla" variant="outline" onPress={report} loading={busy === 'report'} testID="report-submit" />
          </Card>
        </>
      ) : null}

      <SectionHeader title={`Resmî raporlar (${g.reports.length})`} />
      <Card testID="gov-reports">
        {g.reports.length ? (
          g.reports.map((r, i) => (
            <View key={r.id} style={{ gap: 2 }}>
              {i > 0 ? <Divider /> : null}
              <Pressable onPress={() => setOpenReport(openReport === r.id ? null : r.id)} accessibilityRole="button">
                <T variant="heading">{r.title}</T>
              </Pressable>
              <View style={{ flexDirection: 'row', gap: space.xs, alignItems: 'center', flexWrap: 'wrap' }}>
                <T variant="caption">{r.officeName} ·</T>
                <PlayerLink p={r.author} />
                <T variant="caption">· {formatRelative(r.createdAt)}</T>
              </View>
              <T variant="body" numberOfLines={openReport === r.id ? undefined : 3}>
                {r.body}
              </T>
            </View>
          ))
        ) : (
          <T variant="caption">Henüz rapor yayımlanmadı.</T>
        )}
      </Card>
    </Screen>
  )
}
