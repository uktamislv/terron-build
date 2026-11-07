// "Usta qo'shish" / "Ustani tahrirlash" (admin, buxgalter): nom, turi (tugmalar), telefon, mutaxassislik,
// brigada a'zolari soni, izoh. Telefon formati va nom takrori — server (`contractor_phone_invalid`, `contractor_duplicate`).
import { useState, type FormEvent } from 'react'
import { Button, choiceClass, Modal, Notice, TextAreaField, TextField } from '@/components/ui'
import { CONTRACTOR_NAME_MAX, CONTRACTOR_NOTE_MAX, CONTRACTOR_SPECIALTY_MAX, createContractor, updateContractor } from '@/data/contractorsRepo'
import { CONTRACTOR_KINDS, type Contractor, type ContractorKind } from '@/data/types'
import { t } from '@/i18n'
import { errorText } from '@/i18n/errorText'

const tc = t.contractors

export function ContractorFormDialog({
  companyId,
  initial,
  onClose,
  onSaved,
}: {
  companyId: string
  /** Berilsa — tahrirlash. */
  initial?: Contractor | null
  onClose: () => void
  onSaved: (name: string) => void
}) {
  const [name, setName] = useState(initial?.name ?? '')
  const [kind, setKind] = useState<ContractorKind>(initial?.kind ?? 'usta')
  const [phone, setPhone] = useState(initial?.phone ?? '')
  const [specialty, setSpecialty] = useState(initial?.specialty ?? '')
  const [members, setMembers] = useState(initial?.members_count ? String(initial.members_count) : '')
  const [note, setNote] = useState(initial?.note ?? '')
  const [errors, setErrors] = useState<{ name?: boolean; members?: boolean }>({})
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (saving) return
    const trimmed = name.trim()
    const membersCount = members.trim() === '' ? null : /^\d{1,4}$/.test(members.trim()) ? Number(members.trim()) : NaN
    const next = {
      name: !trimmed || trimmed.length > CONTRACTOR_NAME_MAX,
      members: membersCount !== null && !(Number.isInteger(membersCount) && membersCount > 0),
    }
    if (next.name || next.members) {
      setErrors(next)
      return
    }
    setSaving(true)
    setSaveError(null)
    const input = {
      name: trimmed,
      kind,
      phone,
      specialty,
      membersCount: kind === 'brigada' ? membersCount : null,
      note,
    }
    try {
      if (initial) await updateContractor(initial.id, input)
      else await createContractor(companyId, input)
      onSaved(trimmed)
    } catch (err) {
      setSaveError(errorText(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      title={initial ? tc.editTitle : tc.addTitle}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t.common.cancel}
          </Button>
          <Button type="submit" form="contractor-form" loading={saving} disabled={saving}>
            {saving ? t.common.saving : t.common.save}
          </Button>
        </>
      }
    >
      <form id="contractor-form" noValidate onSubmit={(e) => void submit(e)} className="flex flex-col gap-4">
        <TextField
          label={tc.name}
          placeholder={tc.namePlaceholder}
          value={name}
          maxLength={CONTRACTOR_NAME_MAX}
          error={errors.name ? tc.errName : null}
          onChange={(e) => {
            setName(e.target.value)
            setErrors((er) => ({ ...er, name: false }))
          }}
        />
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-sm font-medium text-ink">{tc.kind}</legend>
          <div className="flex flex-wrap gap-2">
            {CONTRACTOR_KINDS.map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={kind === k}
                className={choiceClass({ selected: kind === k })}
                onClick={() => setKind(k)}
              >
                {tc.kinds[k]}
              </button>
            ))}
          </div>
        </fieldset>
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            label={tc.phone}
            placeholder={tc.phonePlaceholder}
            inputMode="tel"
            autoComplete="off"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
          />
          <TextField
            label={tc.specialty}
            placeholder={tc.specialtyPlaceholder}
            value={specialty}
            maxLength={CONTRACTOR_SPECIALTY_MAX}
            onChange={(e) => setSpecialty(e.target.value)}
          />
        </div>
        {kind === 'brigada' && (
          <TextField
            label={tc.membersCount}
            inputMode="numeric"
            autoComplete="off"
            value={members}
            error={errors.members ? tc.errMembers : null}
            onChange={(e) => {
              setMembers(e.target.value)
              setErrors((er) => ({ ...er, members: false }))
            }}
          />
        )}
        <TextAreaField label={tc.note} value={note} maxLength={CONTRACTOR_NOTE_MAX} rows={2} onChange={(e) => setNote(e.target.value)} />
        {saveError && <Notice>{saveError}</Notice>}
      </form>
    </Modal>
  )
}
