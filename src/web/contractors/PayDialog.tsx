// Veb "Pul berish" ustaga (admin, buxgalter): summa, obyekt (majburiy — faqat ustaning kelishuvi bor obyektlar;
// bitta bo'lsa avtomatik), kelishuv (ixtiyoriy — tanlansa obyekt kelishuvdan), sana, admin — kim berdi
// (prorab / buxgalter / admin), admin / buxgalter — pul manbai, ixtiyoriy tilxat rasmi.
// Idempotent: qoralama id'si (useDraftId) — aynan shu yozuvni qayta bosishda ikki marta yozilmaydi; muvaffaqiyatsiz
// saqlashdan keyin maydonlar o'zgarsa yoki `draft_conflict` bo'lsa — yangi id (dialog qotib qolmaydi).
import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { useCompanyId } from '@/auth/activeCompany'
import { useAuth } from '@/auth/authContext'
import { Button, DateField, Modal, Notice, SelectField, TextAreaField, TextField } from '@/components/ui'
import { balanceSentence } from '@/components/contractorBalance'
import { CONTRACTOR_NOTE_MAX, createContractorPayment } from '@/data/contractorsRepo'
import { errorCodeOf } from '@/data/errors'
import { requestPhotoHash } from '@/data/functions'
import { listObjectMembers } from '@/data/objectMembersRepo'
import { listActiveDirectory } from '@/data/profileDirectory'
import { PAYMENT_SOURCES, type Contractor, type ContractorAgreement, type ContractorPayment, type ObjectMember, type PaymentSource, type PersonRef } from '@/data/types'
import { formatSumInput } from '@/domain/cash'
import type { Dec } from '@/domain/decimal'
import { entryDateBounds, entryDateToIso, tashkentDateOf } from '@/domain/entryDate'
import { validateExpenseAmount } from '@/domain/expenses'
import { can, ROLES } from '@/domain/roles'
import { t } from '@/i18n'
import { errorText } from '@/i18n/errorText'
import { PhotoField } from '@/tg/entry/PhotoPicker'
import { draftFingerprint, useDraftId } from '@/tg/entry/useDraftId'
import { usePhotoDraft } from '@/tg/entry/usePhotoDraft'
import { objectsOf } from '@/tg/contractors/contractorChoices'
import { peopleForObject } from './people'

const tc = t.contractors
const PAYER_ROLES = ROLES.filter((r) => can(r, 'pay_contractor'))
/** Kelishuv tanlovidagi "kelishuvsiz" va obyekt tanlanmagan holat. */
const NONE = ''

type Field = 'amount' | 'object' | 'date' | 'payer'

/** Obyektdagi yagona faol kelishuv (avtomatik tanlash uchun), aks holda "kelishuvsiz". */
function soleActive(agreements: readonly ContractorAgreement[], objectId: string): string {
  const active = agreements.filter((a) => a.object_id === objectId && a.status === 'faol')
  return active.length === 1 ? (active[0]?.id ?? NONE) : NONE
}

export function PayDialog({
  contractor,
  agreements,
  balance,
  defaultObjectId,
  onClose,
  onSaved,
}: {
  contractor: Contractor
  /** Shu ustaning kelishuvlari (yopilganlari ham — qarzni to'lash mumkin). Obyekt tanlovi — faqat shulardan. */
  agreements: ContractorAgreement[]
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
  // To'lov faqat usta kelishuvi bor obyektga (server: contractor_not_on_object)
  const objectOptions = useMemo(() => objectsOf(agreements, null), [agreements])
  const [objectId, setObjectId] = useState(() => {
    if (defaultObjectId && objectOptions.some((o) => o.id === defaultObjectId)) return defaultObjectId
    return objectOptions.length === 1 ? (objectOptions[0]?.id ?? NONE) : NONE
  })
  const [agreementId, setAgreementId] = useState(() => (objectId ? soleActive(agreements, objectId) : NONE))
  const [amount, setAmount] = useState('')
  const [date, setDate] = useState(() => tashkentDateOf(Date.now()))
  const [payerId, setPayerId] = useState('')
  const [paymentSource, setPaymentSource] = useState<PaymentSource | ''>('')
  const [note, setNote] = useState('')
  const [payers, setPayers] = useState<PersonRef[]>([])
  const [members, setMembers] = useState<ObjectMember[]>([])
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({})
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const draftIds = useDraftId()
  const photo = usePhotoDraft()

  useEffect(() => {
    if (!isAdmin) return
    let alive = true
    listActiveDirectory(PAYER_ROLES)
      .then((list) => alive && setPayers(list))
      .catch(() => undefined)
    // Prorab — faqat to'lov obyektiga biriktirilgan bo'lsa (server: contractor_payer_invalid)
    listObjectMembers()
      .then((list) => alive && setMembers(list))
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [isAdmin])

  const agreement = agreements.find((a) => a.id === agreementId) ?? null
  const objectAgreements = objectId ? agreements.filter((a) => a.object_id === objectId) : []
  const noAgreements = objectOptions.length === 0
  // "Kim berdi": admin, buxgalter — hammasi; prorab — faqat to'lov obyektiga biriktirilganlar
  const eligiblePayers = peopleForObject(payers, members, agreement?.object_id ?? (objectId || null), ['prorab'])
  const payerValue = eligiblePayers.some((p) => p.id === payerId) ? payerId : ''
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
    // Obyekt — kelishuvdan yoki tanlangan (faqat ustaning kelishuvi bor obyektlar)
    const targetObject = agreement?.object_id ?? (objectOptions.some((o) => o.id === objectId) ? objectId : NONE)
    if (!targetObject) next.object = tc.errObjectRequired
    const paidAt = date ? entryDateToIso(date, nowIso, isAdmin) : undefined
    if (paidAt === undefined) next.date = date ? t.tg.movement.errors.occurredAt : t.tg.date.errRequired
    if (foreignCompany && !payerValue) next.payer = tc.payerRequired
    if (Object.keys(next).length > 0 || !parsed.ok || paidAt === undefined || !targetObject) {
      setErrors(next)
      return
    }
    const payer = isAdmin && payerValue ? payerValue : me.id
    const source = canPickSource && paymentSource ? paymentSource : null
    // Muvaffaqiyatsiz urinishdan keyin maydon o'zgarsa — yangi id (boshqa yozuv)
    const draftId = draftIds.idFor(
      draftFingerprint([contractor.id, agreement?.id, targetObject, parsed.value, date, payer, source, note.trim()]),
    )
    // Yozuv vaqti — shu id uchun bir marta (javobi yo'qolgan saqlash qayta yuborilsa — aynan o'sha vaqt)
    const sentAt = draftIds.freeze(date, paidAt)
    setSaving(true)
    setSaveError(null)
    try {
      const receiptPhotoPath = await photo.resolvePath(companyId)
      const saved = await createContractorPayment({
        id: draftId,
        companyId,
        contractorId: contractor.id,
        agreementId: agreement?.id ?? null,
        objectId: targetObject,
        amount: parsed.value,
        paidAt: sentAt,
        payerId: payer,
        receiptPhotoPath,
        note,
        ...(source ? { paymentSource: source } : {}),
      })
      if (receiptPhotoPath) void requestPhotoHash('contractor_payments', saved.id)
      onSaved(saved)
    } catch (err) {
      // Shu id bilan boshqa yozuv saqlangan — keyingi urinish yangi id bilan
      if (errorCodeOf(err) === 'draft_conflict') draftIds.renew()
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
          <Button type="submit" form="contractor-pay-form" loading={saving} disabled={saving || photo.preparing || noAgreements}>
            {saving ? t.common.saving : t.common.save}
          </Button>
        </>
      }
    >
      <form id="contractor-pay-form" noValidate onSubmit={(e) => void submit(e)} className="flex flex-col gap-4">
        {balance != null && <Notice tone="info">{balanceSentence(balance)}</Notice>}
        {noAgreements && <Notice tone="warn">{tc.payNoAgreements}</Notice>}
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
          {objectOptions.length === 1 ? (
            <TextField label={tc.object} value={objectOptions[0]?.name ?? ''} readOnly disabled />
          ) : (
            <SelectField
              label={tc.object}
              value={objectId}
              error={errors.object ?? null}
              disabled={noAgreements}
              onChange={(v) => {
                setObjectId(v)
                setAgreementId(v ? soleActive(agreements, v) : NONE)
                clear('object')
              }}
            >
              <option value={NONE}>{tc.payObjectChoose}</option>
              {objectOptions.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </SelectField>
          )}
          <SelectField
            label={tc.agreementChoose}
            value={agreementId}
            disabled={!objectId}
            onChange={(v) => {
              setAgreementId(v)
              setSaveError(null)
            }}
          >
            <option value={NONE}>{tc.agreementNone}</option>
            {objectAgreements.map((a) => (
              <option key={a.id} value={a.id}>
                {`${a.work_name}${a.status === 'yopilgan' ? ` (${tc.agreementStatuses.yopilgan})` : ''}`}
              </option>
            ))}
          </SelectField>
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
              value={payerValue}
              error={errors.payer ?? null}
              onChange={(v) => {
                setPayerId(v)
                clear('payer')
              }}
            >
              <option value="">{foreignCompany ? tc.payerChoose : tc.payerMe}</option>
              {eligiblePayers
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
