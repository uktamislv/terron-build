// Veb "Ishni qabul qilish" (admin): faol kelishuv, hajm (kelishuv birligida), hisoblangan summa va reja qoldig'i
// (domain: workAmount, overPlan), sana, qabul qilgan (prorab / admin), ixtiyoriy rasm. Summa serverda qayta
// hisoblanadi (kelishuv narxi bo'yicha) — bu yerda faqat ko'rsatish uchun. Qoralama id'si — useDraftId: muvaffaqiyatsiz
// saqlashdan keyin maydonlar o'zgarsa yoki `draft_conflict` bo'lsa — yangi id (dialog qotib qolmaydi).
import { useEffect, useState, type FormEvent } from 'react'
import { useCompanyId } from '@/auth/activeCompany'
import { useAuth } from '@/auth/authContext'
import { Button, choiceClass, DateField, Modal, Money, Notice, SelectField, TextAreaField, TextField } from '@/components/ui'
import { CONTRACTOR_NOTE_MAX, createWorkAcceptance } from '@/data/contractorsRepo'
import { errorCodeOf } from '@/data/errors'
import { requestPhotoHash } from '@/data/functions'
import { listObjectMembers } from '@/data/objectMembersRepo'
import { listActiveDirectory } from '@/data/profileDirectory'
import type { Contractor, ContractorAgreement, ObjectMember, PersonRef, WorkAcceptance } from '@/data/types'
import type { Dec } from '@/domain/decimal'
import { entryDateBounds, entryDateToIso, tashkentDateOf } from '@/domain/entryDate'
import { can, ROLES } from '@/domain/roles'
import { t } from '@/i18n'
import { errorText } from '@/i18n/errorText'
import { formatSum } from '@/lib/format'
import { PhotoField } from '@/tg/entry/PhotoPicker'
import { draftFingerprint, useDraftId } from '@/tg/entry/useDraftId'
import { usePhotoDraft } from '@/tg/entry/usePhotoDraft'
import { acceptancePreview } from '@/components/contractorPreview'
import { peopleForObject } from './people'

const tc = t.contractors
const ACCEPTOR_ROLES = ROLES.filter((r) => can(r, 'accept_work') && r !== 'super_admin')

export function AcceptDialog({
  contractor,
  agreements,
  acceptedQty,
  onClose,
  onSaved,
}: {
  contractor: Contractor
  /** Faol kelishuvlar. */
  agreements: ContractorAgreement[]
  /** Kelishuv bo'yicha qabul qilingan jami hajm. */
  acceptedQty: ReadonlyMap<string, Dec>
  onClose: () => void
  onSaved: (w: WorkAcceptance) => void
}) {
  const { profile: me } = useAuth()
  const companyId = useCompanyId()
  const foreignCompany = Boolean(me && companyId && me.company_id !== companyId)
  const [agreementId, setAgreementId] = useState(agreements.length === 1 ? (agreements[0]?.id ?? '') : '')
  const [qty, setQty] = useState('')
  const [date, setDate] = useState(() => tashkentDateOf(Date.now()))
  const [acceptedBy, setAcceptedBy] = useState('')
  const [people, setPeople] = useState<PersonRef[]>([])
  const [members, setMembers] = useState<ObjectMember[]>([])
  const [note, setNote] = useState('')
  const [errors, setErrors] = useState<{ agreement?: boolean; qty?: string; date?: string; acceptedBy?: boolean }>({})
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const draftIds = useDraftId()
  const photo = usePhotoDraft()

  useEffect(() => {
    let alive = true
    listActiveDirectory(ACCEPTOR_ROLES)
      .then((list) => alive && setPeople(list))
      .catch(() => undefined)
    // Prorab — faqat kelishuv obyektiga biriktirilgan bo'lsa (server: contractor_accepted_by_invalid)
    listObjectMembers()
      .then((list) => alive && setMembers(list))
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [])

  const agreement = agreements.find((a) => a.id === agreementId) ?? null
  // "Qabul qilgan": admin — hammasi; prorab — faqat kelishuv obyektiga biriktirilganlar
  const acceptors = peopleForObject(people, members, agreement?.object_id ?? null, ['prorab'])
  const acceptorValue = acceptors.some((p) => p.id === acceptedBy) ? acceptedBy : ''
  const preview = agreement ? acceptancePreview(agreement, acceptedQty.get(agreement.id) ?? '0', qty) : null

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!me || !companyId || saving || photo.preparing) return
    const nowIso = new Date().toISOString()
    const acceptedAt = date ? entryDateToIso(date, nowIso, true) : undefined
    const next = {
      agreement: !agreement,
      qty: preview && !preview.qty.ok ? tc.errQty[preview.qty.reason] : undefined,
      date: acceptedAt === undefined ? (date ? t.tg.movement.errors.occurredAt : t.tg.date.errRequired) : undefined,
      acceptedBy: foreignCompany && !acceptorValue,
    }
    if (next.agreement || next.qty || next.date || next.acceptedBy || !agreement || !preview?.qty.ok || acceptedAt === undefined) {
      setErrors(next)
      return
    }
    const acceptor = acceptorValue || me.id
    // Muvaffaqiyatsiz urinishdan keyin maydon o'zgarsa — yangi id (boshqa yozuv)
    const draftId = draftIds.idFor(draftFingerprint([agreement.id, preview.qty.value, date, acceptor, note.trim()]))
    // Yozuv vaqti — shu id uchun bir marta (javobi yo'qolgan saqlash qayta yuborilsa — aynan o'sha vaqt)
    const sentAt = draftIds.freeze(date, acceptedAt)
    setSaving(true)
    setSaveError(null)
    try {
      const photoPath = await photo.resolvePath(companyId)
      const saved = await createWorkAcceptance({
        id: draftId,
        companyId,
        agreementId: agreement.id,
        qty: preview.qty.value,
        acceptedAt: sentAt,
        acceptedBy: acceptor,
        photoPath,
        note,
      })
      if (photoPath) void requestPhotoHash('work_acceptances', saved.id)
      onSaved(saved)
    } catch (err) {
      // Shu id bilan boshqa yozuv saqlangan — keyingi urinish yangi id bilan
      if (errorCodeOf(err) === 'draft_conflict') draftIds.renew()
      if (!photo.handleSaveError(err)) setSaveError(errorText(err))
    } finally {
      setSaving(false)
    }
  }

  const bounds = entryDateBounds(new Date().toISOString(), true)

  return (
    <Modal
      title={tc.acceptTitle(contractor.name)}
      size="lg"
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t.common.cancel}
          </Button>
          <Button type="submit" form="work-accept-form" loading={saving} disabled={saving || photo.preparing || agreements.length === 0}>
            {saving ? t.common.saving : t.common.save}
          </Button>
        </>
      }
    >
      <form id="work-accept-form" noValidate onSubmit={(e) => void submit(e)} className="flex flex-col gap-4">
        {agreements.length === 0 && <Notice tone="warn">{tc.noActiveAgreements}</Notice>}
        {agreements.length > 0 && (
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-sm font-medium text-ink">{tc.agreement}</legend>
            <div className="flex flex-wrap gap-2">
              {agreements.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  aria-pressed={agreementId === a.id}
                  className={choiceClass({ selected: agreementId === a.id })}
                  onClick={() => {
                    setAgreementId(a.id)
                    setErrors({})
                  }}
                >
                  <span className="flex flex-col items-start text-left">
                    <span>{a.work_name}</span>
                    <span className="text-xs font-normal text-muted">
                      {`${a.object_name ?? ''} · ${tc.rateLine(formatSum(a.rate), a.unit)}`}
                    </span>
                  </span>
                </button>
              ))}
            </div>
            {errors.agreement && (
              <p role="alert" className="text-xs text-danger">
                {tc.tg.chooseAgreement}
              </p>
            )}
          </fieldset>
        )}
        {agreement && (
          <>
            <TextField
              label={tc.qty}
              inputMode="decimal"
              autoComplete="off"
              suffix={agreement.unit}
              value={qty}
              error={errors.qty ?? null}
              onChange={(e) => {
                setQty(e.target.value)
                setErrors((er) => ({ ...er, qty: undefined }))
              }}
            />
            {preview && (
              <div className="flex flex-col gap-1 rounded-xl border border-line bg-canvas p-3 text-sm" data-testid="accept-preview">
                <span className="flex items-center justify-between gap-2">
                  <span className="text-muted">{tc.amountCalc}</span>
                  <Money value={preview.amount} />
                </span>
                {preview.planText && <span className={preview.over ? 'font-semibold text-warn' : 'text-muted'}>{preview.planText}</span>}
              </div>
            )}
          </>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <DateField
            label={tc.acceptedAt}
            value={date}
            min={bounds.min}
            max={bounds.max}
            error={errors.date ?? null}
            onChange={(iso) => {
              setDate(iso)
              setErrors((er) => ({ ...er, date: undefined }))
            }}
          />
          <SelectField
            label={tc.acceptedByField}
            value={acceptorValue}
            error={errors.acceptedBy ? tc.payerRequired : null}
            onChange={setAcceptedBy}
          >
            <option value="">{foreignCompany ? tc.payerChoose : tc.payerMe}</option>
            {acceptors
              .filter((p) => p.id !== me?.id)
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {`${p.full_name} (${t.roles[p.role]})`}
                </option>
              ))}
          </SelectField>
        </div>
        <PhotoField
          label={tc.photo}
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
