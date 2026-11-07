// Ish qabuli yoki ustaga to'lovni tuzatish (RPC `correct_entry`): qabulda — faqat hajm va izoh (summa server
// tomonidan kelishuv narxi bo'yicha qayta hisoblanadi), to'lovda — faqat summa va izoh. Sabab majburiy.
// Telegram ilovasi (muallif, 30 daqiqa) va veb uchun umumiy.
import { useState, type FormEvent } from 'react'
import { Button, Notice, TextAreaField, TextField } from '@/components/ui'
import { correctEntry, CORRECTION_NOTE_MAX } from '@/data/correctionsRepo'
import { decEq } from '@/data/draftConflict'
import type { ContractorPayment, WorkAcceptance } from '@/data/types'
import { formatSumInput } from '@/domain/cash'
import { validateExpenseAmount } from '@/domain/expenses'
import { validateQtyInput } from '@/domain/units'
import { t } from '@/i18n'
import { errorText } from '@/i18n/errorText'
import { formatQty } from '@/lib/format'

const tc = t.contractors
const tr = t.correction

export type ContractorCorrectionTarget =
  | { table: 'work_acceptances'; row: Pick<WorkAcceptance, 'id' | 'qty' | 'unit' | 'note' | 'work_name'> }
  | { table: 'contractor_payments'; row: Pick<ContractorPayment, 'id' | 'amount' | 'note' | 'contractor_name'> }

export function ContractorCorrectionForm({
  target,
  remaining,
  size = 'md',
  onCancel,
  onDone,
}: {
  target: ContractorCorrectionTarget
  remaining?: number | null
  size?: 'md' | 'lg'
  onCancel: () => void
  onDone: () => void
}) {
  const acceptance = target.table === 'work_acceptances'
  const [value, setValue] = useState(() =>
    target.table === 'work_acceptances'
      ? formatQty(target.row.qty).replace(/\s/g, '')
      : formatSumInput(target.row.amount.replace('.', ',')),
  )
  const [note, setNote] = useState(target.row.note ?? '')
  const [reason, setReason] = useState('')
  const [errors, setErrors] = useState<{ value?: string; reason?: boolean }>({})
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (saving) return
    const next: { value?: string; reason?: boolean } = {}
    let qtyInput: string | null = null
    let totalAmount: string | null = null
    if (target.table === 'work_acceptances') {
      const q = validateQtyInput(value)
      if (!q.ok) next.value = tc.errQty[q.reason]
      else if (!decEq(q.value, target.row.qty)) qtyInput = q.value
    } else {
      const a = validateExpenseAmount(value)
      if (!a.ok) next.value = a.error === 'required' ? tc.errAmountRequired : tc.errAmountInvalid
      else if (!decEq(a.value, target.row.amount)) totalAmount = a.value
    }
    if (!reason.trim()) next.reason = true
    if (next.value || next.reason) {
      setErrors(next)
      return
    }
    const cleanNote = note.trim()
    setSaving(true)
    setSaveError(null)
    try {
      await correctEntry({
        table: target.table,
        id: target.row.id,
        qtyInput,
        unitId: null,
        totalAmount,
        reason,
        // null — eski izoh qoladi; '' — izoh o'chiriladi
        note: cleanNote === (target.row.note ?? '').trim() ? null : cleanNote,
      })
      onDone()
    } catch (err) {
      setSaveError(errorText(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <form noValidate onSubmit={(e) => void submit(e)} className="flex flex-col gap-4" aria-label={tr.title} data-testid="contractor-correction">
      <p className="text-sm text-muted">{acceptance ? tc.correctIntroAcceptance : tc.correctIntroPayment}</p>
      {remaining != null && (
        <Notice tone="info">
          <span data-testid="correction-remaining">{tr.remaining(remaining)}</span>
        </Notice>
      )}
      <TextField
        label={acceptance ? tc.qty : tc.amount}
        inputMode={acceptance ? 'decimal' : 'numeric'}
        autoComplete="off"
        suffix={target.table === 'work_acceptances' ? (target.row.unit ?? undefined) : t.ui.sum}
        value={value}
        error={errors.value ?? null}
        onChange={(e) => {
          setValue(acceptance ? e.target.value : formatSumInput(e.target.value))
          setErrors((er) => ({ ...er, value: undefined }))
        }}
      />
      <TextAreaField
        label={tr.reason}
        required
        aria-required="true"
        rows={2}
        maxLength={CORRECTION_NOTE_MAX}
        placeholder={tr.reasonPlaceholder}
        value={reason}
        hint={tr.reasonHint}
        error={errors.reason ? tr.errReason : null}
        onChange={(e) => {
          setReason(e.target.value)
          setErrors((er) => ({ ...er, reason: false }))
        }}
      />
      <TextAreaField label={tr.note} rows={2} maxLength={CORRECTION_NOTE_MAX} value={note} hint={tr.noteHint} onChange={(e) => setNote(e.target.value)} />
      {saveError && <Notice>{saveError}</Notice>}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button variant="secondary" size={size} onClick={onCancel}>
          {t.common.cancel}
        </Button>
        <Button type="submit" size={size} loading={saving} disabled={saving}>
          {saving ? t.common.saving : tr.save}
        </Button>
      </div>
    </form>
  )
}
