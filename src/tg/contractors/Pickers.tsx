// Telegram ilovasi ustalar ekranlari uchun tanlov bo'laklari: obyekt chiplari, usta plitkalari, kelishuv tugmalari.
// Tanlov — tugmalar orqali (matn yozish emas), har tugma ≥ 44 px.
import type { ReactNode } from 'react'
import { choiceClass, Notice } from '@/components/ui'
import type { ContractorAgreement } from '@/data/types'
import { t } from '@/i18n'
import { formatSum } from '@/lib/format'
import { SectionTitle } from '../ui'
import type { ContractorChoice, ObjectChoice } from './contractorChoices'

const tc = t.contractors

export function ObjectChips({ objects, value, onChange }: { objects: ObjectChoice[]; value: string | null; onChange: (id: string) => void }) {
  if (objects.length <= 1) return null
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 text-sm font-medium text-ink">{tc.tg.chooseObject}</legend>
      <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 pb-0.5">
        {objects.map((o) => (
          <button
            key={o.id}
            type="button"
            aria-pressed={o.id === value}
            data-testid="contractor-object"
            className={choiceClass({ selected: o.id === value, size: 'md' })}
            onClick={() => onChange(o.id)}
          >
            <span className="whitespace-nowrap">{o.name}</span>
          </button>
        ))}
      </div>
    </fieldset>
  )
}

export function ContractorGrid({
  choices,
  empty,
  sub,
  onPick,
}: {
  choices: ContractorChoice[]
  empty: string
  /** Plitka ostidagi qator (masalan balans yoki ish turi). */
  sub: (c: ContractorChoice) => ReactNode
  onPick: (c: ContractorChoice) => void
}) {
  return (
    <section className="flex flex-col gap-3" aria-label={tc.tg.chooseContractor}>
      <SectionTitle>{tc.tg.chooseContractor}</SectionTitle>
      {choices.length === 0 && <Notice tone="warn">{empty}</Notice>}
      <div className="grid grid-cols-2 gap-2">
        {choices.map((c) => (
          <button
            key={c.contractor.id}
            type="button"
            data-testid="contractor-tile"
            onClick={() => onPick(c)}
            className={choiceClass({ selected: false, shape: 'tile' })}
          >
            <span className="line-clamp-2 text-base leading-snug font-semibold break-words text-ink">{c.contractor.name}</span>
            <span className="text-xs text-muted">{sub(c)}</span>
          </button>
        ))}
      </div>
    </section>
  )
}

export function AgreementChoices({
  agreements,
  value,
  onPick,
  allowNone,
}: {
  agreements: ContractorAgreement[]
  value: string | null
  onPick: (id: string | null) => void
  /** To'lov: "Kelishuvsiz" tanlovi. */
  allowNone?: boolean
}) {
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 text-sm font-medium text-ink">{tc.tg.chooseAgreement}</legend>
      <div className="flex flex-col gap-2">
        {agreements.map((a) => (
          <button
            key={a.id}
            type="button"
            aria-pressed={a.id === value}
            data-testid="agreement-choice"
            className={choiceClass({ selected: a.id === value, size: 'md' })}
            onClick={() => onPick(a.id)}
          >
            <span className="flex min-w-0 flex-col items-start text-left">
              <span className="font-semibold">{a.work_name}</span>
              <span className="text-xs font-normal text-muted">{tc.rateLine(formatSum(a.rate), a.unit)}</span>
            </span>
          </button>
        ))}
        {allowNone && (
          <button
            type="button"
            aria-pressed={value === null}
            data-testid="agreement-none"
            className={choiceClass({ selected: value === null, size: 'md' })}
            onClick={() => onPick(null)}
          >
            {tc.agreementNone}
          </button>
        )}
      </div>
    </fieldset>
  )
}
