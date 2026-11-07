// "Yozuvlar" — ish qabuli va ustaga to'lov qatori va tafsiloti. Muallif 30 daqiqa ichida: "Tuzatish" (qabul —
// hajm, to'lov — summa; izoh; sabab) va "Bekor qilish" (cancel_own_entry). Oyna — `selfCorrection`.
import { useState } from 'react'
import { Camera, HandCoins, HardHat, PencilLine, Trash2 } from 'lucide-react'
import { MovementPhoto } from '@/components/MovementPhoto'
import { ContractorCorrectionForm } from '@/components/corrections/ContractorCorrectionForm'
import { Badge, BottomSheet, Button, DetailRows, EntryRow, Money } from '@/components/ui'
import { cancelOwnEntry, CORRECTION_NOTE_MAX } from '@/data/correctionsRepo'
import { remainingMinutes, selfCorrection, type CorrectableEntry } from '@/domain/corrections'
import { t } from '@/i18n'
import { formatDateTime, formatQtyUnit, formatSum } from '@/lib/format'
import { haptic } from '../telegram'
import { BackLink } from '../ui'
import type { ContractorEntry } from './mineEntries'
import { ReasonForm } from './ReasonForm'

const tm = t.tg.mine
const tc = t.contractors

function correctable(e: ContractorEntry): CorrectableEntry {
  return {
    table: e.kind === 'acceptance' ? 'work_acceptances' : 'contractor_payments',
    createdBy: e.row.created_by,
    createdAt: e.row.created_at,
    deletedAt: e.row.deleted_at,
  }
}

function byOther(e: ContractorEntry, myId: string): boolean {
  return e.row.created_by !== null && e.row.created_by !== myId
}

export function ContractorRow({ entry: e, myId, nowIso, onOpen }: { entry: ContractorEntry; myId: string; nowIso: string; onOpen: () => void }) {
  const fix = selfCorrection(correctable(e), myId, nowIso)
  const acceptance = e.kind === 'acceptance'
  const photo = e.kind === 'acceptance' ? e.row.photo_path : e.row.receipt_photo_path
  return (
    <EntryRow
      as="li"
      testId={acceptance ? 'mine-acceptance' : 'mine-contractor-payment'}
      kind={acceptance ? 'kirim' : 'xarid'}
      icon={acceptance ? <HardHat className="size-5" strokeWidth={1.75} /> : <HandCoins className="size-5" strokeWidth={1.75} />}
      deleted={Boolean(e.row.deleted_at)}
      title={e.row.contractor_name ?? tc.one}
      badge={
        <>
          {photo && <Camera role="img" aria-label={t.movements.hasPhoto} className="size-4 text-muted" strokeWidth={1.75} />}
          {e.row.deleted_at && <Badge tone="danger">{t.movements.deleted}</Badge>}
          {byOther(e, myId) && <Badge tone="info">{tm.enteredByOther}</Badge>}
          {fix.allowed && (
            <Badge tone="info" icon={<PencilLine aria-hidden strokeWidth={2} />}>
              {t.correction.remainingShort(remainingMinutes(fix.remainingMs))}
            </Badge>
          )}
        </>
      }
      meta={
        <>
          <span>
            <span className="font-medium text-ink">{acceptance ? tc.mineAcceptance : tc.minePayment}</span>
            <span>{e.kind === 'acceptance' ? `${e.row.work_name ?? ''} · ${formatQtyUnit(e.row.qty, e.row.unit)}` : (e.row.object_name ?? '')}</span>
          </span>
          <span className="tabular">{formatDateTime(e.kind === 'acceptance' ? e.row.accepted_at : e.row.paid_at)}</span>
        </>
      }
      trailing={<Money value={e.row.amount} />}
      onClick={onOpen}
    />
  )
}

export function ContractorDetailView({
  entry: e,
  myId,
  nowIso,
  onClose,
  onCorrected,
  onCancelled,
}: {
  entry: ContractorEntry
  myId: string
  nowIso: string
  onClose: () => void
  onCorrected: () => void
  onCancelled: () => void
}) {
  const [correcting, setCorrecting] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const fix = selfCorrection(correctable(e), myId, nowIso)
  const acceptance = e.kind === 'acceptance'
  const table = acceptance ? 'work_acceptances' : 'contractor_payments'
  const photo = e.kind === 'acceptance' ? e.row.photo_path : e.row.receipt_photo_path
  return (
    <article className="flex flex-col gap-4" aria-label={tm.detail} data-testid="mine-contractor-detail">
      <BackLink label={t.common.back} onClick={onClose} />
      <div className="flex items-center gap-3">
        <span aria-hidden className="inline-flex size-12 shrink-0 items-center justify-center rounded-xl bg-ice text-navy [&>svg]:size-6">
          {acceptance ? <HardHat strokeWidth={1.75} /> : <HandCoins strokeWidth={1.75} />}
        </span>
        <div className="flex flex-col items-start gap-1">
          <h2 className="text-xl font-semibold text-ink">{acceptance ? tc.mineAcceptance : tc.minePayment}</h2>
          {e.row.deleted_at && <Badge tone="danger">{t.movements.deleted}</Badge>}
          {byOther(e, myId) && <Badge tone="info">{tm.enteredByOther}</Badge>}
        </div>
      </div>
      <div className="flex flex-col gap-1 rounded-xl border border-line bg-paper px-4 py-3">
        <span className="text-sm text-muted">{e.row.contractor_name}</span>
        <Money value={e.row.amount} size="hero" />
      </div>
      {fix.allowed && (
        <Button
          variant="secondary"
          size="lg"
          icon={<PencilLine aria-hidden className="size-5" strokeWidth={1.75} />}
          onClick={() => {
            haptic.tap()
            setCorrecting(true)
          }}
        >
          {t.correction.actionWithTime(remainingMinutes(fix.remainingMs))}
        </Button>
      )}
      {fix.allowed && (
        <Button
          variant="danger"
          size="lg"
          icon={<Trash2 aria-hidden className="size-5" strokeWidth={1.75} />}
          onClick={() => {
            haptic.tap()
            setCancelling(true)
          }}
        >
          {t.correction.cancelAction}
        </Button>
      )}
      <DetailRows
        className="rounded-xl border border-line bg-paper px-4"
        items={
          e.kind === 'acceptance'
            ? [
                { label: tc.workName, value: e.row.work_name },
                { label: tc.qty, value: <span className="tabular">{formatQtyUnit(e.row.qty, e.row.unit)}</span> },
                { label: tc.rate, value: <span className="tabular">{tc.rateLine(formatSum(e.row.rate), e.row.unit ?? '')}</span> },
                { label: tm.sum, value: <span className="tabular font-semibold">{formatSum(e.row.amount)}</span> },
                { label: tm.object, value: e.row.object_name },
                { label: tm.time, value: <span className="tabular">{formatDateTime(e.row.accepted_at)}</span> },
                e.row.note ? { label: t.movements.note, value: <span className="whitespace-pre-wrap">{e.row.note}</span> } : null,
              ]
            : [
                { label: tm.sum, value: <span className="tabular font-semibold">{formatSum(e.row.amount)}</span> },
                e.row.work_name ? { label: tc.agreement, value: e.row.work_name } : null,
                { label: tm.object, value: e.row.object_name ?? tc.noObject },
                { label: tc.paymentSource, value: t.purchases.paymentSources[e.row.payment_source] },
                { label: tm.time, value: <span className="tabular">{formatDateTime(e.row.paid_at)}</span> },
                e.row.note ? { label: t.movements.note, value: <span className="whitespace-pre-wrap">{e.row.note}</span> } : null,
              ]
        }
      />
      {photo ? (
        <MovementPhoto path={photo} alt={acceptance ? tc.photo : tc.receipt} />
      ) : (
        <p className="text-sm text-muted">{acceptance ? tc.noPhoto : tc.noReceipt}</p>
      )}
      {correcting && (
        <BottomSheet title={t.correction.title} onClose={() => setCorrecting(false)}>
          <ContractorCorrectionForm
            target={e.kind === 'acceptance' ? { table: 'work_acceptances', row: e.row } : { table: 'contractor_payments', row: e.row }}
            size="lg"
            remaining={remainingMinutes(fix.remainingMs)}
            onCancel={() => setCorrecting(false)}
            onDone={() => {
              setCorrecting(false)
              onCorrected()
            }}
          />
        </BottomSheet>
      )}
      {cancelling && (
        <BottomSheet title={t.correction.cancelTitle} onClose={() => setCancelling(false)}>
          <ReasonForm
            text={t.correction.cancelText}
            label={t.correction.cancelReason}
            requiredText={t.correction.errCancelReason}
            confirm={t.correction.cancelConfirm}
            maxLength={CORRECTION_NOTE_MAX}
            onCancel={() => setCancelling(false)}
            onSubmit={(reason) => cancelOwnEntry(table, e.row.id, reason)}
            onDone={() => {
              setCancelling(false)
              onCancelled()
            }}
          />
        </BottomSheet>
      )}
    </article>
  )
}
