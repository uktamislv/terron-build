// Veb "Pul berish" ustaga (admin, buxgalter): summa, kelishuv (ixtiyoriy — obyekt kelishuvdan) yoki obyekt,
// sana, admin — kim berdi (prorab / buxgalter / admin), admin / buxgalter — pul manbai, ixtiyoriy tilxat rasmi.
// Idempotent: dialog ochilganda bitta qoralama id'si (qayta bosishda ikki marta yozilmaydi).
import { useEffect, useState, type FormEvent } from 'react'
import { useCompanyId } from '@/auth/activeCompany'
import { useAuth } from '@/auth/authContext'
import { Button, DateField, Modal, Notice, SelectField, TextAreaField, TextField } from '@/components/ui'
import { balanceSentence } from '@/components/contractorBalance'
import { CONTRACTOR_NOTE_MAX, createContractorPayment } from '@/data/contractorsRepo'
import { requestPhotoHash } from '@/data/functions'
import { listActiveDirectory } from '@/data/profileDirectory'
import { PAYMENT_SOURCES, type Contractor, type ContractorAgreement, type ContractorPayment, type ObjectRow, type PaymentSource, type PersonRef } from '@/data/types'
import { formatSumInput } from '@/domain/cash'
import type { Dec } from '@/domain/decimal'
import { entryDateBounds, entryDateToIso, tashkentDateOf } from '@/domain/entryDate'
import { validateExpenseAmount } from '@/domain/expenses'
import { can, ROLES } from '@/domain/roles'
import { t } from '@/i18n'
import { errorText } from '@/i18n/errorText'
import { uuid } from '@/lib/uuid'
import { PhotoField } from '@/tg/entry/PhotoPicker'
import { usePhotoDraft } from '@/tg/entry/usePhotoDraft'

const tc = t.contractors
const PAYER_ROLES = ROLES.filter((r) => can(r, 'pay_contractor'))
/** Kelishuv tanlovidagi "kelishuvsiz" va obyekt tanlovidagi "obyektsiz". */
const NONE = ''

type Field = 'amount' | 'date' | 'payer'

export function PayDialog({
  contractor,
  agreements,
  objects,
  balance,
  defaultObjectId,
  onClose,
  onSaved,
}: {
  contractor: Contractor
  /** Shu ustaning kelishuvlari (yopilganlari ham — qarzni to'lash mumkin). */
  agreements: ContractorAgreement[]
  objects: ObjectRow[]
  /** Joriy balans (filtr bo'yicha) — ko'rsatish uchun. */
  balance?: Dec | null
  defaultObjectId?: string | null
  onClose: () => void
  onSaved: (p: ContractorPayment) => void
}) {
  const { profile: me } = useAuth()
  const companyId = useCompanyId()
  const isAdmin = me?.role === 'admin' || me?.role === 'super_admin'
  const canPickSource = isAdmin || me?.role === 'buxgalter'
  const foreignCompany = Boolean(me && companyId && me.company_id !== companyId)
  const forObject = defaultObjectId ? agreements.filter((a) => a.object_id === defaultObjectId) : agreements
  const [agreementId, setAgreementId] = useState(() => {
    const active = forObject.filter((a) => a.status === 'faol')
    return active.length === 1 ? (active[0]?.id ?? NONE) : NONE
  })
  const [objectId, setObjectId] = useState(defaultObjectId ?? NONE)
  const [amount, setAmount] = useState('')
  const [date, setDate] = useState(() => tashkentDateOf(Date.now()))
  const [payerId, setPayerId] = useState('')
  const [paymentSource, setPaymentSource] = useState<PaymentSource | ''>('')
  const [note, setNote] = useState('')
  const [payers, setPayers] = useState<PersonRef[]>([])
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({})
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [draftId] = useState(() => uuid())
  const photo = usePhotoDraft()

  useEffect(() => {
    if (!isAdmin) return
    let alive = true
    listActiveDirectory(PAYER_ROLES)
      .then((list) => alive && setPayers(list))
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [isAdmin])

  const agreement = agreements.find((a) => a.id === agreementId) ?? null
  const clear = (f: Field) => {
    setErrors((er) => ({ ...er, [f]: undefined }))
    setSaveError(null)
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!me || !companyId || saving || photo.preparing) return
    const nowIso = new Date().toISOString()
    const parsed = validateExpenseAmount(amount)
    const next: Partial<Record<Field, string>> = {}
    if (!parsed.ok) next.amount = parsed.error === 'required' ? tc.errAmountRequired : tc.errAmountInvalid
    const paidAt = date ? entryDateToIso(date, nowIso, isAdmin) : undefined
    if (paidAt === undefined) next.date = date ? t.tg.movement.errors.occurredAt : t.tg.date.errRequired
    if (foreignCompany && !payerId) next.payer = tc.payerRequired
    if (Object.keys(next).length > 0 || !parsed.ok || paidAt === undefined) {
      setErrors(next)
      return
    }
    setSaving(true)
    setSaveError(null)
    try {
      const receiptPhotoPath = await photo.resolvePath(companyId)
      const saved = await createContractorPayment({
        id: draftId,
        companyId,
        contractorId: contractor.id,
        agreementId: agreement?.id ?? null,
        objectId: agreement ? null : objectId || null,
        amount: parsed.value,
        paidAt,
        payerId: isAdmin && payerId ? payerId : me.id,
        receiptPhotoPath,
        note,
        ...(canPickSource && paymentSource ? { paymentSource } : {}),
      })
      if (receiptPhotoPath) void requestPhotoHash('contractor_payments', saved.id)
      onSaved(saved)
    } catch (err) {
      if (!photo.handleSaveError(err)) setSaveError(errorText(err))
    } finally {
      setSaving(false)
    }
  }

  const bounds = entryDateBounds(new Date().toISOString(), isAdmin)

  return (
    <Modal
      title={tc.payTitle(contractor.name)}
      size="lg"
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t.common.cancel}
          </Button>
          <Button type="submit" form="contractor-pay-form" loading={saving} disabled={saving || photo.preparing}>
            {saving ? t.common.saving : t.common.save}
          </Button>
        </>
      }
    >
      <form id="contractor-pay-form" noValidate onSubmit={(e) => void submit(e)} className="flex flex-col gap-4">
        {balance != null && <Notice tone="info">{balanceSentence(balance)}</Notice>}
        <TextField
          label={tc.amount}
          inputMode="numeric"
          autoComplete="off"
          value={amount}
          suffix={t.ui.sum}
          error={errors.amount ?? null}
          onChange={(e) => {
            setAmount(formatSumInput(e.target.value))
            clear('amount')
          }}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField label={tc.agreementChoose} value={agreementId} onChange={setAgreementId}>
            <option value={NONE}>{tc.agreementNone}</option>
            {agreements.map((a) => (
              <option key={a.id} value={a.id}>
                {`${a.work_name} · ${a.object_name ?? ''}${a.status === 'yopilgan' ? ` (${tc.agreementStatuses.yopilgan})` : ''}`}
              </option>
            ))}
          </SelectField>
          {agreement ? (
            <TextField label={tc.object} value={agreement.object_name ?? ''} readOnly disabled />
          ) : (
            <SelectField label={tc.object} value={objectId} onChange={setObjectId}>
              <option value={NONE}>{tc.noObject}</option>
              {objects.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </SelectField>
          )}
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <DateField
            label={tc.paidAt}
            value={date}
            min={bounds.min}
            max={bounds.max}
            hint={isAdmin ? undefined : t.tg.date.pickHint}
            error={errors.date ?? null}
            onChange={(iso) => {
              setDate(iso)
              clear('date')
            }}
          />
          {isAdmin && (
            <SelectField
              label={tc.payer}
              value={payerId}
              error={errors.payer ?? null}
              onChange={(v) => {
                setPayerId(v)
                clear('payer')
              }}
            >
              <option value="">{foreignCompany ? tc.payerChoose : tc.payerMe}</option>
              {payers
                .filter((p) => p.id !== me?.id)
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {`${p.full_name} (${t.roles[p.role]})`}
                  </option>
                ))}
            </SelectField>
          )}
        </div>
        {canPickSource && (
          <SelectField
            label={tc.paymentSource}
            hint={tc.paymentSourceHint}
            value={paymentSource}
            onChange={(v) => setPaymentSource(v === 'podotchet' || v === 'firma' ? v : '')}
          >
            <option value="">{tc.paymentSourceAuto}</option>
            {PAYMENT_SOURCES.map((s) => (
              <option key={s} value={s}>
                {t.purchases.paymentSources[s]}
              </option>
            ))}
          </SelectField>
        )}
        <PhotoField
          label={tc.receipt}
          photo={photo.photo}
          busy={photo.preparing || saving}
          preparing={photo.preparing}
          notice={photo.notice}
          requiredReason={null}
          onPick={(f) => void photo.pick(f)}
          onRemove={photo.remove}
        />
        {photo.error && <Notice>{photo.error}</Notice>}
        <TextAreaField label={tc.note} value={note} rows={2} maxLength={CONTRACTOR_NOTE_MAX} onChange={(e) => setNote(e.target.value)} />
        {saveError && <Notice>{saveError}</Notice>}
      </form>
    </Modal>
  )
}
