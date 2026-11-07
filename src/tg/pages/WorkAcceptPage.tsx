// Telegram ilovasi "Ish qabul" (prorab, admin): usta (plitka, shu obyektda faol kelishuvi borlar) → kelishuv
// (bitta bo'lsa avtomatik) → hajm (kelishuv birligida) → hisoblangan summa va reja qoldig'i → ixtiyoriy rasm →
// MainButton "Saqlash". 3–4 bosish. Joylashuv — kirim kabi (useGeoCapture). Idempotent: qoralama id'si (useDraftId),
// javobi yo'qolgan saqlash — useLostSave. Summa va narx — server (kelishuvdan); bu yerda faqat ko'rsatish.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { useAuth } from '@/auth/authContext'
import { Button, Money, Notice, RetryNotice, SkeletonRows } from '@/components/ui'
import { acceptancePreview } from '@/components/contractorPreview'
import {
  acceptedQtyByAgreement,
  createWorkAcceptance,
  getWorkAcceptanceById,
  listAgreements,
  listContractors,
  listMyWorkAcceptances,
  listWorkAcceptances,
} from '@/data/contractorsRepo'
import { errorCodeOf } from '@/data/errors'
import { requestPhotoHash } from '@/data/functions'
import type { Contractor, ContractorAgreement, Profile, WorkAcceptance } from '@/data/types'
import { add, type Dec } from '@/domain/decimal'
import { entryDateFor } from '@/domain/entryDate'
import { findDuplicateEntry } from '@/domain/rules'
import { t } from '@/i18n'
import { errorText } from '@/i18n/errorText'
import { formatQtyUnit, formatSum } from '@/lib/format'
import { ContractorGrid, AgreementChoices, ObjectChips } from '../contractors/Pickers'
import { contractorsOn, loadLastContractorObject, objectsOf, saveLastContractorObject } from '../contractors/contractorChoices'
import { DateChips } from '../entry/DateChips'
import { TODAY_CHOICE, type DateChipsValue } from '../entry/dateChoice'
import { DuplicateWarning } from '../entry/DuplicateWarning'
import { PhotoErrorBox, PhotoField } from '../entry/PhotoPicker'
import { BigNumberInput, MaterialHeader, NoteField } from '../entry/QtyField'
import { useCompanySettings } from '../entry/useCompanySettings'
import { draftFingerprint, useDraftId } from '../entry/useDraftId'
import { useGeoCapture } from '../entry/useGeoCapture'
import { useLostSave } from '../entry/useLostSave'
import { usePhotoDraft } from '../entry/usePhotoDraft'
import { getWebApp, haptic } from '../telegram'
import { SavedBanner } from '../ui'
import { flashMainButtonSaved, useBackButton, useClosingConfirmation, useMainButton } from '../useTelegramButtons'

const tc = t.contractors
const ta = t.tg.auto
const RECENT_LIMIT = 30
/** Takroriy yozuv tekshiruvi uchun tur (domain findDuplicateEntry: shu odam, obyekt, kelishuv, hajm). */
const DUP_KIND = 'work'
/** Kelishuv yopildi / usta nofaol / o'chirildi — ro'yxat yangilanadi. */
const STALE_CODES = ['contractor_agreement_closed', 'contractor_inactive', 'contractor_agreement_deleted', 'contractor_agreement_not_found']

interface Loaded {
  agreements: ContractorAgreement[]
  contractors: Contractor[]
}

export function WorkAcceptPage() {
  const { profile } = useAuth()
  if (!profile) return null
  return <WorkAccept profile={profile} />
}

function WorkAccept({ profile }: { profile: Profile }) {
  const navigate = useNavigate()
  const companyId = profile.company_id
  const isAdmin = profile.role === 'admin' || profile.role === 'super_admin'
  const settings = useCompanySettings(companyId)
  const [data, setData] = useState<Loaded | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const [accepted, setAccepted] = useState<Map<string, Dec>>(new Map())
  const [recent, setRecent] = useState<WorkAcceptance[]>([])

  const [objectId, setObjectId] = useState<string | null>(null)
  const [contractorId, setContractorId] = useState<string | null>(null)
  const [agreementId, setAgreementId] = useState<string | null>(null)
  const [qty, setQty] = useState('')
  const [qtyError, setQtyError] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const [entryDate, setEntryDate] = useState<DateChipsValue>(TODAY_CHOICE)
  const [dateError, setDateError] = useState<string | null>(null)
  const [duplicate, setDuplicate] = useState(false)
  const draftIds = useDraftId()
  const [saving, setSaving] = useState(false)
  const savingRef = useRef(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [savedText, setSavedText] = useState<{ text: string; meta: string; recovered?: boolean } | null>(null)
  const lostSave = useLostSave((id: string) => getWorkAcceptanceById(id))
  const photo = usePhotoDraft()
  const preparingPhoto = photo.preparing

  useEffect(() => {
    let alive = true
    Promise.all([listAgreements({ status: 'faol' }), listContractors({ activeOnly: true }).catch(() => [] as Contractor[])])
      .then(([agreements, contractors]) => {
        if (!alive) return
        // super_admin boshqa firmalarni ham ko'radi — Mini App faqat o'z firmasida ishlaydi
        const own = agreements.filter((a) => a.company_id === companyId)
        setData({ agreements: own, contractors: contractors.filter((c) => c.company_id === companyId) })
        const objects = objectsOf(own, loadLastContractorObject())
        setObjectId((cur) => (cur && objects.some((o) => o.id === cur) ? cur : (objects[0]?.id ?? null)))
        setLoadError(null)
        // Reja qoldig'i uchun — bo'lmasa ham forma ishlaydi
        Promise.resolve()
          .then(() => listWorkAcceptances({ agreementIds: own.filter((a) => a.planned_qty).map((a) => a.id) }))
          .then((rows) => alive && Array.isArray(rows) && setAccepted(acceptedQtyByAgreement(rows)))
          .catch(() => undefined)
      })
      .catch((err: unknown) => alive && setLoadError(errorText(err)))
    Promise.resolve()
      .then(() => listMyWorkAcceptances(profile.id, RECENT_LIMIT))
      .then((rows) => alive && Array.isArray(rows) && setRecent(rows))
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [companyId, profile.id, reloadKey])

  const objects = useMemo(() => (data ? objectsOf(data.agreements, loadLastContractorObject()) : []), [data])
  const choices = useMemo(() => (data ? contractorsOn(data.agreements, data.contractors, objectId, true) : []), [data, objectId])
  const choice = choices.find((c) => c.contractor.id === contractorId) ?? null
  const agreement = choice?.agreements.find((a) => a.id === agreementId) ?? null
  const step: 'contractor' | 'agreement' | 'details' = !choice ? 'contractor' : !agreement ? 'agreement' : 'details'
  const geo = useGeoCapture(step === 'details')
  const preview = agreement ? acceptancePreview(agreement, accepted.get(agreement.id) ?? '0', qty) : null

  const resetForm = () => {
    setQty('')
    setQtyError(null)
    setNote('')
    setEntryDate(TODAY_CHOICE)
    setDateError(null)
    setDuplicate(false)
    draftIds.renew()
    photo.reset()
    geo.reset()
  }

  const pickContractor = (c: (typeof choices)[number]) => {
    haptic.tap()
    setContractorId(c.contractor.id)
    // Bitta kelishuv — avtomatik
    setAgreementId(c.agreements.length === 1 ? (c.agreements[0]?.id ?? null) : null)
    setSaveError(null)
    setSavedText(null)
    setQtyError(null)
    setDuplicate(false)
  }

  const save = useCallback(
    async (opts: { withoutPhoto?: boolean; confirmDuplicate?: boolean } = {}) => {
      if (savingRef.current || preparingPhoto || !agreement || !choice || !preview) return
      const acceptedAt = entryDateFor(entryDate.choice, entryDate.other, new Date().toISOString(), isAdmin)
      if (acceptedAt === undefined) {
        setDateError(entryDate.choice === 'other' && !entryDate.other ? t.tg.date.errRequired : t.tg.movement.errors.occurredAt)
      }
      if (!preview.qty.ok) setQtyError(tc.errQty[preview.qty.reason])
      if (!preview.qty.ok || acceptedAt === undefined) {
        haptic.error()
        return
      }
      const qtyValue = preview.qty.value
      const nowIso = new Date().toISOString()
      const draftId = draftIds.idFor(draftFingerprint([agreement.id, qtyValue]))
      // Yozuv vaqti — shu id uchun bir marta (javobi yo'qolgan saqlash qayta yuborilsa — aynan o'sha vaqt)
      const sentAt = draftIds.freeze(`${entryDate.choice}|${entryDate.other}`, acceptedAt)
      // Takroriy qabul — ogohlantirish, bloklamaydi (server ham belgi qo'yadi)
      if (!opts.confirmDuplicate) {
        const dup = findDuplicateEntry(
          recent
            .filter((w) => !w.deleted_at && w.created_by)
            .map((w) => ({
              id: w.id,
              createdBy: w.created_by ?? '',
              kind: DUP_KIND,
              objectId: w.object_id,
              materialId: w.agreement_id,
              qtyBase: w.qty,
              createdAt: w.created_at,
            })),
          { id: draftId, createdBy: profile.id, kind: DUP_KIND, objectId: agreement.object_id, materialId: agreement.id, qtyBase: qtyValue, createdAt: nowIso },
          settings.duplicateWindowMinutes,
          [DUP_KIND],
        )
        if (dup) {
          setDuplicate(true)
          haptic.error()
          return
        }
      }
      setDuplicate(false)
      savingRef.current = true
      setSaving(true)
      setSaveError(null)
      const done = (row: WorkAcceptance, recovered: boolean) => {
        lostSave.clear()
        haptic.success()
        flashMainButtonSaved()
        saveLastContractorObject(row.object_id)
        setRecent((list) => [row, ...list.filter((w) => w.id !== row.id)].slice(0, RECENT_LIMIT))
        if (!recovered) setAccepted((m) => new Map(m).set(row.agreement_id, add(m.get(row.agreement_id) ?? '0', row.qty)))
        setSavedText({
          text: tc.acceptSaved(row.work_name ?? agreement.work_name),
          meta: tc.savedMeta(`${formatQtyUnit(row.qty, row.unit ?? agreement.unit)} · ${formatSum(row.amount)}`, row.contractor_name ?? choice.contractor.name),
          recovered,
        })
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
        const [photoPath, geoFix] = await Promise.all([photo.resolvePath(companyId, opts.withoutPhoto), geo.get()])
        const row = await createWorkAcceptance({
          id: draftId,
          companyId,
          agreementId: agreement.id,
          qty: qtyValue,
          acceptedAt: sentAt ?? null,
          photoPath,
          geo: geoFix,
          note,
        })
        // Rasm xeshi — serverda, fonda
        if (photoPath) void requestPhotoHash('work_acceptances', row.id)
        done(row, false)
      } catch (err) {
        haptic.error()
        lostSave.noteError(err, draftId)
        const code = errorCodeOf(err)
        if (code === 'draft_conflict') draftIds.renew()
        if (!photo.handleSaveError(err)) setSaveError(errorText(err))
        // Kelishuv yopilgan / usta nofaol — ro'yxat yangilanadi, usta tanlovi qayta
        if (STALE_CODES.includes(code)) {
          setContractorId(null)
          setAgreementId(null)
          setReloadKey((k) => k + 1)
        }
      } finally {
        savingRef.current = false
        setSaving(false)
      }
    },
    // resetForm — faqat setState va photo/geo (deps ichida)
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [lostSave, agreement, choice, preview, entryDate, isAdmin, recent, draftIds, profile.id, settings.duplicateWindowMinutes, photo, geo, companyId, note, preparingPhoto],
  )

  const onMain = useCallback(() => void save(), [save])
  const onDuplicate = useCallback(() => void save({ confirmDuplicate: true }), [save])
  const back = useCallback(() => {
    setSaveError(null)
    setQtyError(null)
    photo.clearError()
    if (step === 'details' && choice && choice.agreements.length > 1) setAgreementId(null)
    else if (step !== 'contractor') {
      setContractorId(null)
      setAgreementId(null)
    } else navigate('/tg')
  }, [photo, step, choice, navigate])

  useBackButton(back)
  useMainButton(duplicate ? ta.duplicateSave : tc.tg.save, step === 'details' ? (duplicate ? onDuplicate : onMain) : null, preparingPhoto, saving)
  useClosingConfirmation(qty.trim() !== '' || note.trim() !== '' || photo.photo !== null)
  const insideTelegram = getWebApp() !== null
  const qtyRef = useRef<HTMLInputElement>(null)

  return (
    <div className="flex flex-col gap-4" data-testid="work-accept">
      {savedText && <SavedBanner meta={savedText.meta}>{savedText.text}</SavedBanner>}
      {savedText?.recovered && <Notice tone="info">{ta.recoveredSave}</Notice>}
      {loadError && <RetryNotice message={loadError} onRetry={() => setReloadKey((k) => k + 1)} />}
      {!loadError && !data && <SkeletonRows rows={3} />}
      {saveError && step === 'contractor' && <Notice>{saveError}</Notice>}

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
              sub={(c) => (c.agreements.length === 1 ? c.agreements[0]?.work_name : tc.tg.agreementsCount(c.agreements.length))}
              onPick={pickContractor}
            />
          )}
        </>
      )}

      {data && step === 'agreement' && choice && (
        <section className="flex flex-col gap-4" aria-label={choice.contractor.name}>
          <MaterialHeader name={choice.contractor.name} onChange={back} />
          <AgreementChoices
            agreements={choice.agreements}
            value={agreementId}
            onPick={(id) => {
              haptic.select()
              setAgreementId(id)
            }}
          />
        </section>
      )}

      {data && step === 'details' && choice && agreement && preview && (
        <section className="flex flex-col gap-4" aria-label={choice.contractor.name}>
          <MaterialHeader name={choice.contractor.name} onChange={back} />
          <p className="-mt-2 text-sm text-muted">
            {agreement.work_name} · {tc.rateLine(formatSum(agreement.rate), agreement.unit)}
          </p>
          <BigNumberInput
            id="work-qty"
            label={tc.qty}
            value={qty}
            inputMode="decimal"
            suffix={agreement.unit}
            inputRef={qtyRef}
            error={qtyError}
            onChange={(v) => {
              setQty(v)
              setQtyError(null)
              setDuplicate(false)
            }}
          />
          <div className="flex flex-col gap-1 rounded-xl border border-line bg-paper px-4 py-3" data-testid="work-preview">
            <span className="text-sm text-muted">{tc.amountCalc}</span>
            <Money value={preview.amount} size="lg" />
            {preview.planText && (
              <span className={preview.over ? 'text-sm font-semibold text-warn' : 'text-sm text-muted'} data-testid="work-plan">
                {preview.planText}
              </span>
            )}
          </div>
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
            label={tc.photo}
            photo={photo.photo}
            busy={photo.preparing || saving}
            preparing={photo.preparing}
            notice={photo.notice}
            onPick={(f) => void photo.pick(f)}
            onRemove={photo.remove}
          />
          <NoteField label={tc.note} value={note} onChange={setNote} />
          {duplicate && (
            <DuplicateWarning minutes={settings.duplicateWindowMinutes} busy={saving} onConfirm={onDuplicate} onCancel={() => setDuplicate(false)} />
          )}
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
