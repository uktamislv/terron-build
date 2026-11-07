// Usta kartochkasi (veb): ma'lumot, balans, kelishuvlar (reja va bajarilish chizig'i — domain `planProgress`),
// tarix (qabul + to'lov, sana bo'yicha). Amallar (tugmalar) — sahifadan (`footer`, `agreementActions`).
import type { ReactNode } from 'react'
import { HandCoins, HardHat } from 'lucide-react'
import { Badge, DetailSheet, EntryRow, LevelBar, Money, Notice, RetryNotice, SkeletonRows } from '@/components/ui'
import { ContractorBalancePill } from '@/components/ContractorBalancePill'
import type { Contractor, ContractorAgreement } from '@/data/types'
import { planProgress } from '@/domain/contractors'
import type { Dec } from '@/domain/decimal'
import { t } from '@/i18n'
import { formatDateTime, formatQty, formatQtyUnit, formatSum } from '@/lib/format'
import type { HistoryItem } from './summary'

const tc = t.contractors

export function AgreementProgress({ agreement: a, accepted }: { agreement: ContractorAgreement; accepted: Dec }) {
  const pct = planProgress(a.planned_qty, accepted)
  return (
    <div className="flex flex-col gap-1.5">
      {a.planned_qty && pct !== null ? (
        <>
          <span className="tabular text-sm text-muted">
            {tc.planLine(formatQtyUnit(accepted, a.unit), formatQtyUnit(a.planned_qty, a.unit))} · {tc.planPct(formatQty(pct, 0))}
          </span>
          <LevelBar label={tc.planLabel(a.work_name)} value={Number(pct)} max={100} />
        </>
      ) : (
        <span className="tabular text-sm text-muted">{tc.planNone(formatQtyUnit(accepted, a.unit))}</span>
      )}
    </div>
  )
}

export function ContractorDetail({
  contractor: c,
  balance,
  agreements,
  acceptedQty,
  history,
  historyError,
  onRetryHistory,
  agreementActions,
  historyActions,
  footer,
  error,
  onClose,
}: {
  contractor: Contractor
  balance: Dec
  agreements: ContractorAgreement[]
  acceptedQty: ReadonlyMap<string, Dec>
  /** null — yuklanmoqda. */
  history: HistoryItem[] | null
  historyError: string | null
  onRetryHistory: () => void
  agreementActions?: (a: ContractorAgreement) => ReactNode
  historyActions?: (h: HistoryItem) => ReactNode
  footer?: ReactNode
  error?: string | null
  onClose: () => void
}) {
  return (
    <DetailSheet title={c.name} onClose={onClose} size="lg" footer={footer}>
      <div className="flex flex-col gap-5" data-testid="contractor-detail">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-canvas p-4">
          <div className="flex flex-col gap-1">
            <span className="flex flex-wrap items-center gap-2 text-sm text-muted">
              <span>{tc.kinds[c.kind]}</span>
              {c.specialty && <span>· {c.specialty}</span>}
              {c.members_count && <span>· {tc.membersShort(c.members_count)}</span>}
              {!c.is_active && <Badge tone="neutral">{tc.inactive}</Badge>}
            </span>
            {c.phone && (
              <a href={`tel:${c.phone}`} className="tabular inline-flex min-h-11 items-center font-semibold text-brand hover:underline">
                {c.phone}
              </a>
            )}
          </div>
          <ContractorBalancePill balance={balance} testId="detail-balance" />
        </div>
        {c.note && <p className="text-sm whitespace-pre-wrap text-muted">{c.note}</p>}

        <section className="flex flex-col gap-2" aria-label={tc.agreements}>
          <h3 className="text-base font-semibold text-ink">{tc.agreements}</h3>
          {agreements.length === 0 && <p className="text-sm text-muted">{tc.noAgreements}</p>}
          <ul className="flex flex-col gap-2">
            {agreements.map((a) => (
              <li key={a.id} data-testid="agreement-row" className="flex flex-col gap-2 rounded-xl border border-line bg-paper p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex min-w-0 flex-col">
                    <span className="font-semibold text-ink">{a.work_name}</span>
                    <span className="text-sm text-muted">
                      {a.object_name} · {tc.rateLine(formatSum(a.rate), a.unit)}
                    </span>
                  </div>
                  <Badge tone={a.status === 'faol' ? 'info' : 'neutral'}>{tc.agreementStatuses[a.status]}</Badge>
                </div>
                <AgreementProgress agreement={a} accepted={acceptedQty.get(a.id) ?? '0'} />
                {agreementActions && <div className="flex flex-wrap gap-2">{agreementActions(a)}</div>}
              </li>
            ))}
          </ul>
        </section>

        <section className="flex flex-col gap-2" aria-label={tc.history}>
          <h3 className="text-base font-semibold text-ink">{tc.history}</h3>
          {historyError && <RetryNotice message={historyError} onRetry={onRetryHistory} />}
          {!history && !historyError && <SkeletonRows rows={2} />}
          {history && history.length === 0 && <p className="text-sm text-muted">{tc.historyEmpty}</p>}
          {history && history.length > 0 && (
            <ul className="flex flex-col gap-2">
              {history.map((h) => (
                <HistoryRow key={h.key} item={h} actions={historyActions?.(h)} />
              ))}
            </ul>
          )}
        </section>
        {error && <Notice>{error}</Notice>}
      </div>
    </DetailSheet>
  )
}

function HistoryRow({ item: h, actions }: { item: HistoryItem; actions?: ReactNode }) {
  const deleted = Boolean(h.row.deleted_at)
  if (h.kind === 'acceptance') {
    const w = h.row
    return (
      <EntryRow
        as="li"
        testId="history-acceptance"
        kind="kirim"
        icon={<HardHat className="size-5" strokeWidth={1.75} />}
        deleted={deleted}
        title={w.work_name ?? tc.acceptanceKind}
        badge={deleted ? <Badge tone="danger">{t.movements.deleted}</Badge> : <Badge tone="ok">{tc.acceptanceKind}</Badge>}
        meta={
          <>
            <span className="tabular">{formatQtyUnit(w.qty, w.unit)}</span>
            <span>{w.object_name}</span>
            {w.accepted_by_name && <span>{tc.acceptedBy(w.accepted_by_name)}</span>}
            <span className="tabular">{formatDateTime(w.accepted_at)}</span>
            {w.note && <span className="text-ink">{w.note}</span>}
            {actions}
          </>
        }
        trailing={<Money value={w.amount} />}
      />
    )
  }
  const p = h.row
  return (
    <EntryRow
      as="li"
      testId="history-payment"
      kind="xarid"
      icon={<HandCoins className="size-5" strokeWidth={1.75} />}
      deleted={deleted}
      title={tc.paymentKind}
      badge={
        <>
          {deleted && <Badge tone="danger">{t.movements.deleted}</Badge>}
          <Badge tone="neutral">{t.purchases.paymentSources[p.payment_source]}</Badge>
        </>
      }
      meta={
        <>
          <span>{p.work_name ?? p.object_name ?? tc.noObject}</span>
          {p.payer_name && <span>{tc.paidBy(p.payer_name)}</span>}
          <span className="tabular">{formatDateTime(p.paid_at)}</span>
          {p.note && <span className="text-ink">{p.note}</span>}
          {actions}
        </>
      }
      trailing={<Money value={p.amount} />}
    />
  )
}
