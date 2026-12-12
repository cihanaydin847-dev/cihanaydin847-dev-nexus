import { router } from 'expo-router'
import { View } from 'react-native'
import { ROADMAP, formatAkce, formatRate, type BankOverviewDto } from '@hanedan/shared'
import { NavRow } from '@/components/Dynasty'
import { Roadmap } from '@/components/Roadmap'
import { StatementList, useStatement } from '@/components/Statement'
import { Button, Card, Divider, ErrorState, Icon, Loading, Screen, SectionHeader, T } from '@/components/ui'
import { useApi, useRefreshOnFocus } from '@/lib/useApi'
import { useSession } from '@/lib/session'
import { colors, space } from '@/theme'

const fmtNo = (n: string) => n.replace(/(.{2})(.{4})(.{3})(.{3})/, '$1 $2 $3 $4')

export default function Economy() {
  const bank = useApi<BankOverviewDto>('/bank/overview')
  const st = useStatement(15)
  const { profile } = useSession()
  useRefreshOnFocus(() => Promise.all([bank.reload(), st.reload()]), !!bank.data)
  const b = bank.data

  return (
    <Screen refreshing={bank.refreshing || st.refreshing} onRefresh={() => void Promise.all([bank.reload(), st.reload()])} testID="economy-screen">
      <T variant="title" style={{ paddingTop: space.sm }}>
        Ekonomi
      </T>
      <Card gold testID="bank-card">
        {b ? (
          <>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <T variant="label">Ana hesap</T>
              <Icon name="bank" color={colors.gold} />
            </View>
            <T variant="display" style={{ fontSize: 30, color: colors.goldBright, letterSpacing: 0.5 }} testID="bank-balance">
              {formatAkce(b.main.balance)}
            </T>
            <T variant="caption" style={{ letterSpacing: 2 }} testID="bank-number">
              {fmtNo(b.main.number)}
            </T>
            {b.savings ? (
              <T variant="body" style={{ fontSize: 14, color: colors.textSecondary }} testID="savings-balance">
                Birikim: {formatAkce(b.savings.balance)}
              </T>
            ) : null}
            <View style={{ flexDirection: 'row', gap: space.sm }}>
              <Button title="Para gönder" icon="send" onPress={() => router.push('/para-gonder')} style={{ flex: 1 }} testID="go-transfer" />
              <Button title="Birikim" icon="piggy-bank-outline" variant="outline" onPress={() => router.push('/birikim')} style={{ flex: 1 }} testID="go-savings" />
            </View>
          </>
        ) : bank.error ? (
          <ErrorState message={bank.error} onRetry={bank.reload} />
        ) : (
          <Loading />
        )}
      </Card>
      {b ? (
        <T variant="caption">
          Transfer vergisi {formatRate(b.tax.transferTaxBps)} (gönderen öder), gelir vergisi {formatRate(b.tax.incomeTaxBps)} (maaştan kesilir). Vergiler Devlet Hazinesi'nde toplanır. Tüm para hareketleri çift taraflı defterle sunucuda kaydedilir.
        </T>
      ) : null}

      <Card testID="finance-nav">
        <NavRow icon="handshake-outline" title="Krediler" text="Kredi al, kredi ver; taksitler otomatik tahsil edilir" onPress={() => router.push('/krediler')} testID="nav-loans" />
        <Divider />
        <NavRow icon="scale-unbalanced" title="Borç ve alacaklar" text="Krediler ve ödenmemiş maaşlar" onPress={() => router.push('/borclar')} testID="nav-debts" />
        <Divider />
        <NavRow icon="chart-box-outline" title="Ekonomi göstergeleri" text="Para arzı, devlet hazinesi, vergiler, kredi hacmi" onPress={() => router.push('/ekonomi-gostergeleri')} testID="nav-indicators" />
      </Card>

      <SectionHeader title="Şirketler" />
      <Card testID="companies-card">
        <NavRow icon="office-building-outline" title="Şirketler" text="Şirket kur, ürün sat, ortak ol, çalışan işe al" onPress={() => router.push('/sirketler')} testID="nav-companies" />
        <Divider />
        <NavRow icon="chart-line" title="Hisse piyasası" text="Şirket hisselerini al, sat, devret" onPress={() => router.push('/borsa')} testID="nav-market-eco" />
        <Divider />
        <NavRow icon="file-sign" title="Ticari sözleşmeler" text="Tedarik ve hizmet anlaşmaları, taksitli ödemeler" onPress={() => router.push('/sozlesmeler')} testID="nav-trade-contracts" />
      </Card>

      <SectionHeader title="Kariyer" />
      <Card testID="career-card">
        <NavRow
          icon="briefcase-outline"
          title={profile?.jobTitle ? `${profile.jobTitle} · ${profile.employer}` : 'İş bul, maaş kazan'}
          text={profile?.jobTitle ? 'Sözleşmen, maaş ödemelerin ve kariyer geçmişin' : 'Oyuncuların ve hanedanların açtığı ilanlara başvur'}
          onPress={() => router.push('/kariyer')}
          testID="nav-career"
        />
        <Divider />
        <NavRow icon="account-tie-outline" title="İşveren paneli" text="İş ilanı aç, çalışan al, maaşları yönet" onPress={() => router.push('/isveren')} testID="nav-employer-eco" />
      </Card>

      <SectionHeader title="Hesap hareketleri" action="Tümü" onAction={() => router.push('/hesap-dokumu')} />
      <StatementList st={st} />

      <SectionHeader title="Gelecek özellikler" />
      <Roadmap
        items={[
          { icon: 'bank-outline', title: 'Merkez Bankası ve vergi politikası', text: 'Seçilmiş başkan ve hükümetin faiz/vergi kararları.', phase: ROADMAP.politics! },
        ]}
      />
    </Screen>
  )
}
