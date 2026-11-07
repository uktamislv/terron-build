// Telegram ilovasi "Ustaga pul" (prorab, admin): tepada "Qo'limdagi pul", usta (plitka — shu obyektdagi balans
// bilan) → summa → (kelishuv: bitta bo'lsa avtomatik) → ixtiyoriy tilxat rasmi → MainButton "Saqlash".
// Pul manbai — server qoidasi (podotchet oluvchi bo'lsa — podotchet). Prorab — faqat o'z nomidan, obyekt majburiy.
// Idempotent: qoralama id'si (useDraftId), javobi yo'qolgan saqlash — useLostSave.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { useAuth } from '@/auth/authContext'
import { Button, Notice, RetryNotice, SkeletonRows } from '@/components/ui'
import { balanceSentence } from '@/components/contractorBalance'
import { getMyBalance } from '@/data/cashRepo'
import {
  createContractorPayment,
  getContractorPaymentById,
  listAgreements,
  listContractorBalances,
  listContractors,
} from '@/data/contractorsRepo'
import { errorCodeOf } from '@/data/errors'
import { requestPhotoHash } from '@/data/functions'
import type { Contractor, ContractorAgreement, ContractorBalanceRow, ContractorPayment, Profile } from '@/data/types'
import { formatSumInput } from '@/domain/cash'
import { contractorBalance } from '@/domain/contractors'
import type { Dec } from '@/domain/decimal'
import { entryDateFor } from '@/domain/entryDate'
import { validateExpenseAmount } from '@/domain/expenses'
import { t } from '@/i18n'
import { errorText } from '@/i18n/errorText'
import { formatSum } from '@/lib/format'
import { AgreementChoices, ContractorGrid, ObjectChips } from '../contractors/Pickers'
import { contractorsOn, loadLastContractorObject, objectsOf, saveLastContractorObject, type ContractorChoice } from '../contractors/contractorChoices'
import { DateChips } from '../entry/DateChips'
import { TODAY_CHOICE, type DateChipsValue } from '../entry/dateChoice'
import { PhotoErrorBox, PhotoField } from '../entry/PhotoPicker'
import { BigNumberInput, MaterialHeader, NoteField } from '../entry/QtyField'
import { draftFingerprint, useDraftId } from '../entry/useDraftId'
import { useLostSave } from '../entry/useLostSave'
import { usePhotoDraft } from '../entry/usePhotoDraft'
import { BalanceCard } from '../purchase/PurchaseDetails'
import { getWebApp, haptic } from '../telegram'
import { SavedBanner } from '../ui'
import { flashMainButtonSaved, useBackButton, useClosingConfirmation, useMainButton } from '../useTelegramButtons'

const tc = t.contractors
const ta = t.tg.auto

interface Loaded {
  agreements: ContractorAgreement[]
  contractors: Contractor[]
  balances: ContractorBalanceRow[]
}

export function ContractorPayPage() {
  const { profile } = useAuth()
  if (!profile) return null
  return <ContractorPay profile={profile} />
}

/** Usta × obyekt balansi (view qatorlari) — domain formulasi bilan. */
function balanceOn(balances: readonly ContractorBalanceRow[], contractorId: string, objectId: string | null): Dec {
  const rows = balances.filter((b) => b.contractor_id === contractorId && b.object_id === objectId)
  return contractorBalance({ accepted: rows.map((r) => r.accepted_total), paid: rows.map((r) => r.paid_total) }).balance
}

function ContractorPay({ profile }: { profile: Profile }) {
  const navigate = useNavigate()
  const companyId = profile.company_id
  const isAdmin = profile.role === 'admin' || profile.role === 'super_admin'
  const [data, setData] = useState<Loaded | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const [cash, setCash] = useState<{ value: string | null; failed: boolean } | null>(null)
  const [cashKey, setCashKey] = useState(0)

  const [objectId, setObjectId] = useState<string | null>(null)
  const [contractorId, setContractorId] = useState<string | null>(null)
  const [agreementId, setAgreementId] = useState<string | null>(null)
  const [amount, setAmount] = useState('')
  const [amountError, setAmountError] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const [entryDate, setEntryDate] = useState<DateChipsValue>(TODAY_CHOICE)
  const [dateError, setDateError] = useState<string | null>(null)
  const draftIds = useDraftId()
  const [saving, setSaving] = useState(false)
  const savingRef = useRef(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [savedText, setSavedText] = useState<{ text: string; meta: string; recovered?: boolean } | null>(null)
  const lostSave = useLostSave((id: string) => getContractorPaymentById(id))
  const photo = usePhotoDraft()
  const preparingPhoto = photo.preparing

  useEffect(() => {
    let alive = true
    Promise.all([
      listAgreements(),
      listContractors().catch(() => [] as Contractor[]),
      listContractorBalances().catch(() => [] as ContractorBalanceRow[]),
    ])
      .then(([agreements, contractors, balances]) => {
        if (!alive) return
        const own = agreements.filter((a) => a.company_id === companyId)
        setData({
          agreements: own,
          contractors: contractors.filter((c) => c.company_id === companyId),
          balances: balances.filter((b) => b.company_id === companyId),
        })
        const objects = objectsOf(own, loadLastContractorObject())
        setObjectId((cur) => (cur && objects.some((o) => o.id === cur) ? cur : (objects[0]?.id ?? null)))
        setLoadError(null)
      })
      .catch((err: unknown) => alive && setLoadError(errorText(err)))
    return () => {
      alive = false
    }
  }, [companyId, reloadKey])

  // Qo'limdagi pul (podotchet) — xato bo'lsa "noma'lum"
  useEffect(() => {
    let alive = true
    getMyBalance(companyId, profile.id)
      .then((b) => alive && setCash({ value: b.balance, failed: false }))
      .catch(() => alive && setCash({ value: null, failed: true }))
    return () => {
      alive = false
    }
  }, [companyId, profile.id, cashKey])

  const objects = useMemo(() => (data ? objectsOf(data.agreements, loadLastContractorObject()) : []), [data])
  const choices = useMemo(() => (data ? contractorsOn(data.agreements, data.contractors, objectId, false) : []), [data, objectId])
  const choice = choices.find((c) => c.contractor.id === contractorId) ?? null
  const agreement = choice?.agreements.find((a) => a.id === agreementId) ?? null
  const step: 'contractor' | 'details' = choice ? 'details' : 'contractor'
  const balance = choice && data ? balanceOn(data.balances, choice.contractor.id, objectId) : null

  const resetForm = () => {
    setAmount('')
    setAmountError(null)
    setNote('')
    setEntryDate(TODAY_CHOICE)
    setDateError(null)
    draftIds.renew()
    photo.reset()
  }

  const pickContractor = (c: ContractorChoice) => {
    haptic.tap()
    setContractorId(c.contractor.id)
    // Bitta kelishuv — avtomatik (obyekt kelishuvdan); bir nechta — tanlov ixtiyoriy
    setAgreementId(c.agreements.length === 1 ? (c.agreements[0]?.id ?? null) : null)
    setSaveError(null)
    setSavedText(null)
  }

  const save = useCallback(
    async (opts: { withoutPhoto?: boolean } = {}) => {
      if (savingRef.current || preparingPhoto || !choice || !objectId) return
      const parsed = validateExpenseAmount(amount)
      const paidAt = entryDateFor(entryDate.choice, entryDate.other, new Date().toISOString(), isAdmin)
      if (paidAt === undefined) {
        setDateError(entryDate.choice === 'other' && !entryDate.other ? t.tg.date.errRequired : t.tg.movement.errors.occurredAt)
      }
      if (!parsed.ok) setAmountError(parsed.error === 'required' ? tc.errAmountRequired : tc.errAmountInvalid)
      if (!parsed.ok || paidAt === undefined) {
        haptic.error()
        return
      }
      const draftId = draftIds.idFor(draftFingerprint([choice.contractor.id, agreement?.id ?? objectId, parsed.value]))
      // To'lov vaqti — shu id uchun bir marta (javobi yo'qolgan saqlash qayta yuborilsa — aynan o'sha vaqt)
      const sentAt = draftIds.freeze(`${entryDate.choice}|${entryDate.other}`, paidAt)
      savingRef.current = true
      setSaving(true)
      setSaveError(null)
      const done = (row: ContractorPayment, recovered: boolean) => {
        lostSave.clear()
        haptic.success()
        flashMainButtonSaved()
        if (row.object_id) saveLastContractorObject(row.object_id)
        setSavedText({
          text: tc.paySaved(row.contractor_name ?? choice.contractor.name, formatSum(row.amount)),
          meta: tc.savedMeta(t.purchases.paymentSources[row.payment_source], row.object_name ?? ''),
          recovered,
        })
        // Balans va qo'limdagi pul — serverdan qayta
        setCashKey((k) => k + 1)
        setReloadKey((k) => k + 1)
        setContractorId(null)
        setAgreementId(null)
        resetForm()
      }
      try {
        const lost = await lostSave.check()
        if (lost) {
          done(lost, true)
          return
        }
        const receiptPhotoPath = await photo.resolvePath(companyId, opts.withoutPhoto)
        const row = await createContractorPayment({
          id: draftId,
          companyId,
          contractorId: choice.contractor.id,
          agreementId: agreement?.id ?? null,
          objectId,
          amount: parsed.value,
          paidAt: sentAt ?? null,
          payerId: profile.id,
          receiptPhotoPath,
          note,
        })
        if (receiptPhotoPath) void requestPhotoHash('contractor_payments', row.id)
        done(row, false)
      } catch (err) {
        haptic.error()
        lostSave.noteError(err, draftId)
        if (errorCodeOf(err) === 'draft_conflict') draftIds.renew()
        if (!photo.handleSaveError(err)) setSaveError(errorText(err))
      } finally {
        savingRef.current = false
        setSaving(false)
      }
    },
    // resetForm — faqat setState va photo (deps ichida)
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [lostSave, choice, agreement, objectId, amount, entryDate, isAdmin, draftIds, photo, companyId, note, profile.id, preparingPhoto],
  )

  const onMain = useCallback(() => void save(), [save])
  const back = useCallback(() => {
    setSaveError(null)
    setAmountError(null)
    photo.clearError()
    if (step === 'details') {
      setContractorId(null)
      setAgreementId(null)
    } else navigate('/tg')
  }, [photo, step, navigate])

  useBackButton(back)
  useMainButton(tc.tg.save, step === 'details' ? onMain : null, preparingPhoto, saving)
  useClosingConfirmation(amount.trim() !== '' || note.trim() !== '' || photo.photo !== null)
  const insideTelegram = getWebApp() !== null

  return (
    <div className="flex flex-col gap-4" data-testid="contractor-pay">
      <BalanceCard balance={cash} />
      {savedText && <SavedBanner meta={savedText.meta}>{savedText.text}</SavedBanner>}
      {savedText?.recovered && <Notice tone="info">{ta.recoveredSave}</Notice>}
      {loadError && <RetryNotice message={loadError} onRetry={() => setReloadKey((k) => k + 1)} />}
      {!loadError && !data && <SkeletonRows rows={3} />}

      {data && step === 'contractor' && (
        <>
          {objects.length === 0 && <Notice tone="warn">{tc.tg.noContractors}</Notice>}
          <ObjectChips
            objects={objects}
            value={objectId}
            onChange={(id) => {
              haptic.select()
              setObjectId(id)
            }}
          />
          {objects.length > 0 && (
            <ContractorGrid
              choices={choices}
              empty={tc.tg.noAgreementsHere}
              sub={(c) => balanceSentence(balanceOn(data.balances, c.contractor.id, objectId))}
              onPick={pickContractor}
            />
          )}
        </>
      )}

      {data && step === 'details' && choice && (
        <section className="flex flex-col gap-4" aria-label={choice.contractor.name}>
          <MaterialHeader name={choice.contractor.name} onChange={back} />
          {balance !== null && (
            <p className="-mt-2 text-sm text-muted" data-testid="pay-balance">
              {balanceSentence(balance)}
            </p>
          )}
          <BigNumberInput
            id="contractor-pay-amount"
            label={tc.amount}
            value={amount}
            inputMode="numeric"
            suffix={t.ui.sum}
            error={amountError}
            onChange={(v) => {
              setAmount(formatSumInput(v))
              setAmountError(null)
            }}
          />
          {choice.agreements.length > 1 && (
            <AgreementChoices
              agreements={choice.agreements}
              value={agreementId}
              allowNone
              onPick={(id) => {
                haptic.select()
                setAgreementId(id)
              }}
            />
          )}
          <DateChips
            value={entryDate}
            isAdmin={isAdmin}
            error={dateError}
            onChange={(next) => {
              setEntryDate(next)
              setDateError(null)
            }}
          />
          <PhotoField
            label={tc.receipt}
            photo={photo.photo}
            busy={photo.preparing || saving}
            preparing={photo.preparing}
            notice={photo.notice}
            onPick={(f) => void photo.pick(f)}
            onRemove={photo.remove}
          />
          <NoteField label={tc.note} value={note} onChange={setNote} />
          {saveError && <RetryNotice message={saveError} onRetry={onMain} />}
          {photo.error && <PhotoErrorBox message={photo.error} busy={saving} onRetry={onMain} onWithoutPhoto={() => void save({ withoutPhoto: true })} />}
          {!insideTelegram && (
            <Button size="lg" onClick={onMain} disabled={preparingPhoto} loading={saving}>
              {saving ? t.common.saving : tc.tg.save}
            </Button>
          )}
        </section>
      )}
    </div>
  )
}
