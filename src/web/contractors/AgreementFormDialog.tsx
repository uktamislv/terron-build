// "Kelishuv qo'shish" / tahrirlash (admin, buxgalter): obyekt, ixtiyoriy smeta qatori (joriy smetadagi "ish"
// turi — tanlansa ish turi, birlik va reja hajmi to'ldiriladi), ish turi, birlik (tugmalar yoki "Boshqa"),
// bir birlik narxi (so'm), reja hajmi. Server tekshiradi: smeta qatori shu obyektniki (`contractor_estimate_item_invalid`).
import { useEffect, useState, type FormEvent } from 'react'
import { Button, choiceClass, Modal, Notice, SelectField, TextAreaField, TextField } from '@/components/ui'
import { CONTRACTOR_NOTE_MAX, createAgreement, updateAgreement, WORK_NAME_MAX, WORK_UNIT_MAX } from '@/data/contractorsRepo'
import { listEstimateItems, listEstimates } from '@/data/estimatesRepo'
import type { Contractor, ContractorAgreement, EstimateItem, ObjectRow } from '@/data/types'
import { formatSumInput, parseSumInput } from '@/domain/cash'
import { cmp } from '@/domain/decimal'
import { validateQtyInput } from '@/domain/units'
import { t } from '@/i18n'
import { errorText } from '@/i18n/errorText'
import { formatQty, formatQtyUnit } from '@/lib/format'

const tc = t.contractors
const OTHER = '__other'

type Field = 'object' | 'workName' | 'unit' | 'rate' | 'planned'

/** Dec → tahrirlanadigan matn: "1250,5" (minglik bo'shliqsiz, kasr vergul bilan). */
function qtyText(v: string): string {
  return formatQty(v).replace(/\s/g, '')
}

export function AgreementFormDialog({
  companyId,
  contractor,
  objects,
  initial,
  defaultObjectId,
  onClose,
  onSaved,
}: {
  companyId: string
  contractor: Contractor
  objects: ObjectRow[]
  initial?: ContractorAgreement | null
  defaultObjectId?: string | null
  onClose: () => void
  onSaved: () => void
}) {
  const presetUnits = tc.units
  const [objectId, setObjectId] = useState(initial?.object_id ?? defaultObjectId ?? (objects.length === 1 ? (objects[0]?.id ?? '') : ''))
  const [estimateItemId, setEstimateItemId] = useState(initial?.estimate_item_id ?? '')
  const [workName, setWorkName] = useState(initial?.work_name ?? '')
  const initialUnit = initial?.unit ?? ''
  const [unitChoice, setUnitChoice] = useState(initialUnit === '' ? '' : presetUnits.includes(initialUnit) ? initialUnit : OTHER)
  const [customUnit, setCustomUnit] = useState(initialUnit && !presetUnits.includes(initialUnit) ? initialUnit : '')
  const [rate, setRate] = useState(initial ? formatSumInput(initial.rate.replace('.', ',')) : '')
  const [planned, setPlanned] = useState(initial?.planned_qty ? qtyText(initial.planned_qty) : '')
  const [note, setNote] = useState(initial?.note ?? '')
  // Smeta qatorlari obyekt bo'yicha (boshqa obyektniki — hali yuklanmoqda)
  const [loadedItems, setLoadedItems] = useState<{ objectId: string; items: EstimateItem[] } | null>(null)
  const items = !objectId ? [] : loadedItems?.objectId === objectId ? loadedItems.items : null
  const [errors, setErrors] = useState<Partial<Record<Field, boolean>>>({})
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)

  // Joriy smetaning "ish" qatorlari (xato yoki smeta yo'q — tanlovsiz, forma baribir ishlaydi)
  useEffect(() => {
    if (!objectId) return
    let alive = true
    listEstimates(objectId)
      .then(async (list) => {
        const current = list.find((e) => e.is_current)
        const rows = current ? await listEstimateItems(current.id) : []
        if (alive) setLoadedItems({ objectId, items: rows.filter((i) => i.item_type === 'ish') })
      })
      .catch(() => alive && setLoadedItems({ objectId, items: [] }))
    return () => {
      alive = false
    }
  }, [objectId])

  const unit = unitChoice === OTHER ? customUnit.trim() : unitChoice
  const itemOptions = items ?? []

  const pickItem = (id: string) => {
    setEstimateItemId(id)
    const item = itemOptions.find((i) => i.id === id)
    if (!item) return
    setWorkName(item.name.slice(0, WORK_NAME_MAX))
    const u = (item.unit ?? '').trim()
    if (u) {
      if (presetUnits.includes(u)) setUnitChoice(u)
      else {
        setUnitChoice(OTHER)
        setCustomUnit(u.slice(0, WORK_UNIT_MAX))
      }
    }
    if (cmp(item.qty, '0') > 0) setPlanned(qtyText(item.qty))
    setErrors({})
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (saving) return
    const rateDec = parseSumInput(rate)
    const plannedCheck = planned.trim() === '' ? null : validateQtyInput(planned)
    const next: Partial<Record<Field, boolean>> = {
      object: !objectId,
      workName: !workName.trim() || workName.trim().length > WORK_NAME_MAX,
      unit: !unit || unit.length > WORK_UNIT_MAX,
      rate: rateDec === null || cmp(rateDec, '0') <= 0,
      planned: plannedCheck !== null && !plannedCheck.ok,
    }
    if (Object.values(next).some(Boolean) || rateDec === null) {
      setErrors(next)
      return
    }
    setSaving(true)
    setSaveError(null)
    const input = {
      contractorId: contractor.id,
      objectId,
      workName,
      unit,
      rate: rateDec,
      plannedQty: plannedCheck?.ok ? plannedCheck.value : null,
      estimateItemId: estimateItemId || null,
      note,
    }
    try {
      if (initial) await updateAgreement(initial.id, input)
      else await createAgreement(companyId, input)
      onSaved()
    } catch (err) {
      setSaveError(errorText(err))
    } finally {
      setSaving(false)
    }
  }

  const clear = (f: Field) => setErrors((er) => ({ ...er, [f]: false }))

  return (
    <Modal
      title={`${initial ? tc.editAgreement : tc.addAgreement}: ${contractor.name}`}
      size="lg"
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t.common.cancel}
          </Button>
          <Button type="submit" form="agreement-form" loading={saving} disabled={saving}>
            {saving ? t.common.saving : t.common.save}
          </Button>
        </>
      }
    >
      <form id="agreement-form" noValidate onSubmit={(e) => void submit(e)} className="flex flex-col gap-4">
        <SelectField
          label={tc.object}
          value={objectId}
          error={errors.object ? tc.errObject : null}
          onChange={(v) => {
            setObjectId(v)
            setEstimateItemId('')
            clear('object')
          }}
        >
          <option value="">{tc.objectChoose}</option>
          {objects.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
            </option>
          ))}
        </SelectField>
        {objectId && (
          <SelectField
            label={tc.estimateItem}
            hint={items === null ? tc.estimateLoading : itemOptions.length === 0 ? tc.estimateEmpty : tc.estimateHint}
            value={estimateItemId}
            disabled={items === null || itemOptions.length === 0}
            onChange={pickItem}
          >
            <option value="">{tc.estimateNone}</option>
            {itemOptions.map((i) => (
              <option key={i.id} value={i.id}>
                {`${i.name} — ${formatQtyUnit(i.qty, i.unit)}`}
              </option>
            ))}
          </SelectField>
        )}
        <TextField
          label={tc.workName}
          placeholder={tc.workNamePlaceholder}
          value={workName}
          maxLength={WORK_NAME_MAX}
          error={errors.workName ? tc.errWorkName : null}
          onChange={(e) => {
            setWorkName(e.target.value)
            clear('workName')
          }}
        />
        <fieldset className="flex flex-col gap-2" aria-describedby={errors.unit ? 'agreement-unit-error' : undefined}>
          <legend className="mb-1 text-sm font-medium text-ink">{tc.unit}</legend>
          <div className="flex flex-wrap gap-2">
            {[...presetUnits, OTHER].map((u) => (
              <button
                key={u}
                type="button"
                aria-pressed={unitChoice === u}
                className={choiceClass({ selected: unitChoice === u })}
                onClick={() => {
                  setUnitChoice(u)
                  clear('unit')
                }}
              >
                {u === OTHER ? tc.unitOther : u}
                {u !== OTHER && tc.unitHints[u] && <span className="text-xs font-normal text-muted">{` (${tc.unitHints[u]})`}</span>}
              </button>
            ))}
          </div>
          {unitChoice === OTHER && (
            <TextField
              label={tc.unitCustom}
              value={customUnit}
              maxLength={WORK_UNIT_MAX}
              onChange={(e) => {
                setCustomUnit(e.target.value)
                clear('unit')
              }}
            />
          )}
          {errors.unit && (
            <p id="agreement-unit-error" role="alert" className="text-xs text-danger">
              {tc.errUnit}
            </p>
          )}
        </fieldset>
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            label={tc.rate}
            inputMode="numeric"
            autoComplete="off"
            suffix={unit ? `${t.ui.sum} / ${unit}` : t.ui.sum}
            hint={unit === 'ish' ? tc.rateHintIsh : undefined}
            value={rate}
            error={errors.rate ? tc.errRate : null}
            onChange={(e) => {
              setRate(formatSumInput(e.target.value))
              clear('rate')
            }}
          />
          <TextField
            label={tc.plannedQty}
            inputMode="decimal"
            autoComplete="off"
            suffix={unit || undefined}
            hint={tc.plannedHint}
            value={planned}
            error={errors.planned ? tc.errPlanned : null}
            onChange={(e) => {
              setPlanned(e.target.value)
              clear('planned')
            }}
          />
        </div>
        <TextAreaField label={tc.note} value={note} rows={2} maxLength={CONTRACTOR_NOTE_MAX} onChange={(e) => setNote(e.target.value)} />
        {saveError && <Notice>{saveError}</Notice>}
      </form>
    </Modal>
  )
}
