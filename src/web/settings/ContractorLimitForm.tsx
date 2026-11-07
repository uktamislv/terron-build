// Sozlamalar → "Ustalar": ustaga ruxsat etilgan avans (`companies.contractor_advance_limit`, so'm, ≥ 0).
// Usta + obyekt bo'yicha to'langan − qabul qilingan shu summadan oshsa — `usta_avans_ortiq`. Saqlash — admin (RLS).
import { useEffect, useState, type FormEvent } from 'react'
import { Button, Card, Notice, RetryNotice, SkeletonRows, TextField } from '@/components/ui'
import { getContractorAdvanceLimit, updateContractorAdvanceLimit } from '@/data/contractorsRepo'
import { formatSumInput, parseSumInput } from '@/domain/cash'
import { t } from '@/i18n'
import { errorText } from '@/i18n/errorText'

const tc = t.contractors

export function ContractorLimitForm({ companyId, canEdit }: { companyId: string; canEdit: boolean }) {
  const [value, setValue] = useState<string | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const [invalid, setInvalid] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [done, setDone] = useState(false)

  useEffect(() => {
    let alive = true
    getContractorAdvanceLimit(companyId)
      .then((v) => {
        if (!alive) return
        setValue(formatSumInput(v.replace('.', ',')))
        setLoadError(null)
      })
      .catch((err: unknown) => alive && setLoadError(errorText(err)))
    return () => {
      alive = false
    }
  }, [companyId, reloadKey])

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!canEdit || saving || value === null) return
    // Bo'sh — 0 (har qanday ortiqcha avans ogohlantiriladi)
    const parsed = value.trim() === '' ? '0' : parseSumInput(value)
    if (parsed === null) {
      setInvalid(true)
      return
    }
    setSaving(true)
    setSaveError(null)
    try {
      await updateContractorAdvanceLimit(companyId, parsed)
      setValue(formatSumInput(parsed.replace('.', ',')))
      setDone(true)
    } catch (err) {
      setSaveError(errorText(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Card>
      <form noValidate onSubmit={(e) => void submit(e)} className="flex flex-col gap-4" aria-label={tc.settingsTitle}>
        <h2 className="text-base font-semibold text-ink">{tc.settingsTitle}</h2>
        {loadError && <RetryNotice message={loadError} onRetry={() => setReloadKey((k) => k + 1)} />}
        {!loadError && value === null && <SkeletonRows rows={1} />}
        {value !== null && (
          <TextField
            label={tc.settingsLimit}
            hint={tc.settingsLimitHint}
            inputMode="numeric"
            autoComplete="off"
            suffix={t.ui.sum}
            value={value}
            disabled={!canEdit}
            error={invalid ? tc.settingsErr : null}
            onChange={(e) => {
              setValue(formatSumInput(e.target.value))
              setInvalid(false)
              setDone(false)
            }}
          />
        )}
        {saveError && <Notice>{saveError}</Notice>}
        {done && <Notice tone="ok">{tc.settingsSaved}</Notice>}
        {canEdit && value !== null && (
          <div className="flex justify-end">
            <Button type="submit" disabled={saving}>
              {saving ? t.common.saving : t.common.save}
            </Button>
          </div>
        )}
      </form>
    </Card>
  )
}
