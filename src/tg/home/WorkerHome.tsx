// Prorab / omborchi bosh ekrani: ikki katta "Kirim" / "Chiqim" plitkasi va bugungi yozuvlar.
import type { ReactNode } from 'react'
import { Link, useNavigate } from 'react-router'
import { ArrowDownLeft, ArrowUpRight, ChevronRight, HandCoins, HardHat } from 'lucide-react'
import { cx, EntryRow, type EntryKind, RetryNotice, SkeletonRows } from '@/components/ui'
import { listMyMovementsSince } from '@/data/movementsRepo'
import { listMyOpenPurchases } from '@/data/openPurchasesRepo'
import type { Movement, MyOpenPurchase, Profile } from '@/data/types'
import type { EntryType } from '@/domain/movements'
import { tgExtraFor } from '@/domain/roles'
import { unitLabel } from '@/domain/units'
import { t } from '@/i18n'
import { formatTime } from '@/lib/format'
import { useLoad, type Loaded } from '@/lib/useLoad'
import { PendingReceipts } from '../movement/PendingReceipts'
import { makeMovementPrefillState } from '../movement/prefill'
import { saveEntryType } from '../movement/prefs'
import { haptic } from '../telegram'
import { SectionTitle } from '../ui'
import { Greeting } from './Greeting'
import { CONTRACTOR_EXTRAS, extraLink } from './sections'
import { tashkentDayStartIso, todayOnly } from './usage'

const th = t.tg.home
/** Bugungi ro'yxatda ko'rsatiladigan qatorlar (hisoblagichlar — bugungi barcha yozuvlardan). */
const TODAY_LIST_LIMIT = 20

export function WorkerHome({ profile, sections }: { profile: Profile; sections?: ReactNode }) {
  // Bugungi yozuvlar — sana chegarasi bilan (oxirgi N ta emas): hisoblagich 20 da to'xtab qolmasin
  const recent = useLoad(() => listMyMovementsSince(profile.id, tashkentDayStartIso()), profile.id)
  // "Qabul kutilmoqda" — xato bo'lsa ko'rsatilmaydi (bosh ekran baribir ishlaydi)
  const open = useLoad(() => Promise.resolve().then(() => listMyOpenPurchases()), profile.id)
  const navigate = useNavigate()
  const pending = open.data ?? []
  return (
    <WorkerHomeView
      name={profile.full_name}
      roleLabel={t.roles[profile.role]}
      today={{ ...recent, data: recent.data ? todayOnly(recent.data) : null }}
      pending={
        <PendingReceipts
          rows={pending}
          showObject={new Set(pending.map((r) => r.object_id)).size > 1}
          onPick={(r: MyOpenPurchase) => {
            saveEntryType('kirim')
            navigate('/tg/movement', {
              state: makeMovementPrefillState({
                type: 'kirim',
                objectId: r.object_id,
                materialId: r.material_id,
                qtyBase: r.remaining_qty_base,
                purchaseId: r.purchase_id,
              }),
            })
          }}
        />
      }
      sections={sections}
      contractorTiles={tgExtraFor(profile.role).some((k) => CONTRACTOR_EXTRAS.includes(k))}
      onStart={(type) => {
        haptic.tap()
        // Kirim/chiqim ekrani shu turni tanlangan holda ochiladi (eslab qolingan tur)
        saveEntryType(type)
      }}
    />
  )
}

function ActionTile({ type, onStart, count }: { type: EntryType; onStart: (type: EntryType) => void; count: number | null }) {
  const kirim = type === 'kirim'
  return (
    <Link
      to="/tg/movement"
      onClick={() => onStart(type)}
      className={cx(
        'flex min-h-24 flex-col justify-between rounded-2xl p-4 text-white transition-[filter,transform] active:scale-[0.98] active:brightness-95 motion-reduce:active:scale-100',
        kirim ? 'bg-ok' : 'bg-brand',
      )}
    >
      <span className="flex items-center justify-between">
        <span aria-hidden className="inline-flex size-10 items-center justify-center rounded-xl bg-white/15">
          {kirim ? <ArrowDownLeft className="size-6" strokeWidth={2} /> : <ArrowUpRight className="size-6" strokeWidth={2} />}
        </span>
        {count !== null ? (
          <span className="tabular rounded-full bg-white/15 px-2.5 py-1 text-sm font-semibold">{th.todayCount(count)}</span>
        ) : (
          <ChevronRight aria-hidden className="size-5" strokeWidth={2} />
        )}
      </span>
      <span className="mt-3 flex flex-col">
        <span className="text-xl leading-tight font-semibold">{t.movements.types[type]}</span>
        <span className="text-sm text-white">{kirim ? th.kirimHint : th.chiqimHint}</span>
      </span>
    </Link>
  )
}

/** Ustalar: "Ish qabul" va "Ustaga pul" — ikkinchi qator plitkalar (oq fon, ko'k belgi). */
function ContractorTiles() {
  const tiles = [
    { link: extraLink('work'), icon: <HardHat className="size-6" strokeWidth={1.75} /> },
    { link: extraLink('contractor_pay'), icon: <HandCoins className="size-6" strokeWidth={1.75} /> },
  ]
  return (
    <section aria-label={t.contractors.title} className="grid grid-cols-2 gap-3">
      {tiles.map(({ link, icon }) => (
        <Link
          key={link.key}
          to={link.to}
          onClick={haptic.tap}
          data-testid={`home-${link.key}`}
          className="flex min-h-20 flex-col justify-between rounded-2xl border border-line bg-paper p-4 text-ink transition-colors hover:border-line-hover active:bg-ice"
        >
          <span aria-hidden className="inline-flex size-10 items-center justify-center rounded-xl bg-ice text-brand">
            {icon}
          </span>
          <span className="mt-2 flex flex-col">
            <span className="text-lg leading-tight font-semibold">{link.label}</span>
            {link.hint && <span className="text-sm text-muted">{link.hint}</span>}
          </span>
        </Link>
      ))}
    </section>
  )
}

/** Bugungi shu turdagi (o'chirilmagan) yozuvlar soni; ma'lumot hali yuklanmagan bo'lsa — null. */
function countOf(rows: Movement[] | null, type: EntryType): number | null {
  return rows ? rows.filter((m) => m.type === type && !m.deleted_at).length : null
}

/** Bugungi yozuv qatori. */
export function MovementEntry({ m }: { m: Movement }): ReactNode {
  const kind: EntryKind =
    m.type === 'kirim' ? 'kirim' : m.type === 'chiqim' ? 'chiqim' : m.type === 'transfer_in' || m.type === 'transfer_out' ? 'transfer' : 'neutral'
  return (
    <EntryRow
      as="li"
      kind={kind}
      deleted={Boolean(m.deleted_at)}
      title={m.material_name ?? ''}
      meta={
        <>
          <span>{m.object_name}</span>
          <span className="tabular">{formatTime(m.created_at)}</span>
        </>
      }
      qty={{ value: m.qty_input, unit: unitLabel({ unit: m.unit_input, variant: m.unit_variant }) }}
      baseQty={m.base_unit ? { value: m.qty_base, unit: m.base_unit } : undefined}
    />
  )
}

export function WorkerHomeView({
  name,
  roleLabel,
  today,
  onStart,
  sections,
  pending,
  contractorTiles = false,
}: {
  name: string | null
  roleLabel?: string
  today: Loaded<Movement[]>
  onStart: (type: EntryType) => void
  /** "Qabul kutilmoqda (N)" — plitkalar ostida. */
  pending?: ReactNode
  /** "Bo'limlar" — plitkalar ostida (Qoldiq, Tasdiqlash, Sanash). */
  sections?: ReactNode
  /** Prorab: "Ish qabul" / "Ustaga pul" plitkalari. */
  contractorTiles?: boolean
}) {
  return (
    <div className="flex flex-col gap-5">
      <Greeting name={name} sub={roleLabel} />
      <section aria-label={th.actions} className="grid grid-cols-2 gap-3">
        <ActionTile type="kirim" onStart={onStart} count={countOf(today.data, 'kirim')} />
        <ActionTile type="chiqim" onStart={onStart} count={countOf(today.data, 'chiqim')} />
      </section>
      {contractorTiles && <ContractorTiles />}
      {pending}
      {sections}
      <section aria-label={th.today} className="flex flex-col gap-2">
        <SectionTitle>{th.today}</SectionTitle>
        {today.error && <RetryNotice message={today.error} onRetry={today.reload} />}
        {today.loading && <SkeletonRows rows={2} />}
        {today.data && today.data.length === 0 && <p className="text-sm text-muted">{th.todayEmpty}</p>}
        {today.data && today.data.length > 0 && (
          <ul className="flex flex-col gap-2">
            {today.data.slice(0, TODAY_LIST_LIMIT).map((m) => (
              <MovementEntry key={m.id} m={m} />
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
