import { useState } from 'react'
import { ScrollView, View } from 'react-native'
import { Choice } from '@/components/Dynasty'
import { StatementList, useStatement } from '@/components/Statement'
import { Screen } from '@/components/ui'

const FILTERS = [
  { value: 'ALL', label: 'Tümü', types: '' },
  { value: 'TRANSFER', label: 'Transfer', types: 'TRANSFER,REVERSAL' },
  { value: 'SALARY', label: 'Maaş', types: 'SALARY' },
  { value: 'LOAN', label: 'Kredi', types: 'LOAN_DISBURSEMENT,LOAN_REPAYMENT' },
  { value: 'DYNASTY', label: 'Hanedan', types: 'DYNASTY_FOUNDING_FEE,DYNASTY_DEPOSIT,DYNASTY_PAYOUT,DYNASTY_BONUS,DYNASTY_DISSOLUTION' },
  { value: 'SAVINGS', label: 'Birikim', types: 'SAVINGS_DEPOSIT,SAVINGS_WITHDRAWAL' },
] as const
type Filter = (typeof FILTERS)[number]['value']

export default function StatementScreen() {
  const [f, setF] = useState<Filter>('ALL')
  return (
    <Screen edges={['bottom']} testID="statement-screen">
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <View style={{ paddingRight: 8 }}>
          <Choice options={FILTERS.map((x) => ({ value: x.value, label: x.label }))} value={f} onChange={setF} testIDPrefix="tx-filter" />
        </View>
      </ScrollView>
      <Filtered key={f} types={FILTERS.find((x) => x.value === f)!.types} />
    </Screen>
  )
}

function Filtered({ types }: { types: string }) {
  const st = useStatement(30, { types })
  return <StatementList st={st} />
}
