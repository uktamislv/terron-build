// "Ustalar" (`/contractors`): admin, direktor, buxgalter, super_admin. Obyekt filtri, 3 kartochka (qilingan ish,
// to'langan, firma qarzi / ortiqcha avans), ustalar jadvali (balans belgisi), Excel. Usta kartochkasi: kelishuvlar
// (reja chizig'i), tarix (qabul + to'lov), amallar: usta qo'shish/tahrirlash, kelishuv qo'shish/yopish, pul berish
// (admin, buxgalter), ishni qabul qilish (admin), yozuvni o'chirish/tiklash (admin). Direktor — faqat ko'rish.
// Havola: `?contractor=<id>&object=<id>` — shu usta kartochkasi (ogohlantirishlardan).
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router'
import { Banknote, HandCoins, HardHat, Pencil, PencilLine, Plus, RotateCcw, Trash2, TriangleAlert, Wallet } from 'lucide-react'
import { useCompanyId } from '@/auth/activeCompany'
import { useAuth } from '@/auth/authContext'
import { ContractorBalancePill } from '@/components/ContractorBalancePill'
import { ContractorCorrectionForm } from '@/components/corrections/ContractorCorrectionForm'
import {
  Badge,
  Button,
  DataTable,
  EmptyState,
  EntryRow,
  FilterBar,
  Modal,
  Money,
  Notice,
  PageHeader,
  RetryNotice,
  SkeletonRows,
  StatTile,
  type FilterDef,
} from '@/components/ui'
import {
  acceptedQtyByAgreement,
  listAgreements,
  listContractorBalances,
  listContractorPayments,
  listContractors,
  listWorkAcceptances,
  restoreContractorPayment,
  restoreWorkAcceptance,
  setAgreementStatus,
  setContractorActive,
  softDeleteContractorPayment,
  softDeleteWorkAcceptance,
} from '@/data/contractorsRepo'
import { listObjects } from '@/data/objectsRepo'
import type { Contractor, ContractorAgreement, ContractorBalanceRow, ContractorPayment, ObjectRow, WorkAcceptance } from '@/data/types'
import { contractorBalance } from '@/domain/contractors'
import { isZero } from '@/domain/decimal'
import { can } from '@/domain/roles'
import { t } from '@/i18n'
import { errorText } from '@/i18n/errorText'
import { exportFileName, exportWorkbook } from '@/lib/excelExport'
import { formatSum } from '@/lib/format'
import { isUuid } from '@/lib/uuid'
import { AcceptDialog } from '../contractors/AcceptDialog'
import { AgreementFormDialog } from '../contractors/AgreementFormDialog'
import { ContractorDetail } from '../contractors/ContractorDetail'
import { ContractorFormDialog } from '../contractors/ContractorFormDialog'
import { PayDialog } from '../contractors/PayDialog'
import { mergeHistory, summarize, totals, type ContractorSummary, type HistoryItem } from '../contractors/summary'
import { ExportButton } from '../ExportButton'
import { contractorsSheet } from '../exports'
import { HistoryLink } from '../history/HistoryLink'

const tc = t.contractors
const icon = { strokeWidth: 1.75 } as const

interface PageData {
  contractors: Contractor[]
  agreements: ContractorAgreement[]
  balances: ContractorBalanceRow[]
  objects: ObjectRow[]
}

type Dialog =
  | { kind: 'contractor'; initial: Contractor | null }
  | { kind: 'agreement'; contractor: Contractor; initial: ContractorAgreement | null }
  | { kind: 'pay'; contractor: Contractor }
  | { kind: 'accept'; contractor: Contractor }
  | { kind: 'closeAgreement'; agreement: ContractorAgreement }
  | { kind: 'deleteEntry'; item: HistoryItem }
  | { kind: 'correctEntry'; item: HistoryItem }
  | null

export function ContractorsPage() {
  const { profile: me } = useAuth()
  // super_admin — faol firma (yon menyudagi tanlagich)
  const companyId = useCompanyId()
  const [params, setParams] = useSearchParams()
  const [objectId, setObjectId] = useState(() => (isUuid(params.get('object')) ? (params.get('object') as string) : ''))
  const [showInactive, setShowInactive] = useState(false)
  const [data, setData] = useState<PageData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const [openId, setOpenId] = useState<string | null>(() => (isUuid(params.get('contractor')) ? params.get('contractor') : null))
  const [historyKey, setHistoryKey] = useState(0)
  // Kartochka tarixi — so'rov kaliti bilan (boshqa usta yoki qayta yuklash — hali yuklanmoqda)
  const [historyState, setHistoryState] = useState<{
    key: string
    data: { acceptances: WorkAcceptance[]; payments: ContractorPayment[] } | null
    error: string | null
  } | null>(null)
  const [dialog, setDialog] = useState<Dialog>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const role = me?.role
  const isAdmin = role === 'admin' || role === 'super_admin'
  const canManage = role ? can(role, 'manage_contractors') : false
  const canPay = canManage && role !== undefined && can(role, 'pay_contractor')
  const canAccept = isAdmin && role !== undefined && can(role, 'accept_work')
  const canSeeDeleted = isAdmin || role === 'direktor'
  const reload = useCallback(() => setReloadKey((k) => k + 1), [])

  // Havola parametrlari bir marta ishlatiladi
  useEffect(() => {
    if (!params.has('contractor') && !params.has('object')) return
    const next = new URLSearchParams(params)
    next.delete('contractor')
    next.delete('object')
    setParams(next, { replace: true })
  }, [params, setParams])

  useEffect(() => {
    if (!companyId) return
    let alive = true
    Promise.all([listContractors(), listAgreements(), listContractorBalances(), listObjects()])
      .then(([contractors, agreements, balances, objects]) => {
        if (!alive) return
        setData({ contractors, agreements, balances, objects: objects.filter((o) => o.company_id === companyId) })
        setError(null)
      })
      .catch((err: unknown) => alive && setError(errorText(err)))
    return () => {
      alive = false
    }
  }, [companyId, reloadKey])

  // Kartochka tarixi: shu ustaning barcha qabul va to'lovlari (admin/direktor — o'chirilganlari ham)
  const historyReq = openId ? `${openId}|${historyKey}|${reloadKey}|${canSeeDeleted}` : null
  useEffect(() => {
    if (!openId || !historyReq) return
    let alive = true
    Promise.all([
      listWorkAcceptances({ contractorId: openId, includeDeleted: canSeeDeleted }),
      listContractorPayments({ contractorId: openId, includeDeleted: canSeeDeleted }),
    ])
      .then(([acceptances, payments]) => alive && setHistoryState({ key: historyReq, data: { acceptances, payments }, error: null }))
      .catch((err: unknown) => alive && setHistoryState({ key: historyReq, data: null, error: errorText(err) }))
    return () => {
      alive = false
    }
  }, [openId, canSeeDeleted, historyReq])
  const current = historyState && historyState.key === historyReq ? historyState : null
  const history = current?.data ?? null
  const historyError = current?.error ?? null

  const objectFilter = objectId || null
  const rows = useMemo<ContractorSummary[]>(() => {
    if (!data) return []
    const list = summarize(data.contractors, data.agreements, data.balances, objectFilter)
    return showInactive ? list : list.filter((r) => r.contractor.is_active || !isZero(r.balance))
  }, [data, objectFilter, showInactive])
  const sums = useMemo(() => (data ? totals(data.balances, objectFilter) : null), [data, objectFilter])

  if (!me || !companyId) return null

  const open = data?.contractors.find((c) => c.id === openId) ?? null
  const openAgreements = open ? (data?.agreements ?? []).filter((a) => a.contractor_id === open.id) : []
  const openBalance = open
    ? contractorBalance({
        accepted: (data?.balances ?? []).filter((b) => b.contractor_id === open.id).map((b) => b.accepted_total),
        paid: (data?.balances ?? []).filter((b) => b.contractor_id === open.id).map((b) => b.paid_total),
      }).balance
    : '0'
  const acceptedQty = acceptedQtyByAgreement(history?.acceptances ?? [])
  const merged = history ? mergeHistory(history.acceptances, history.payments) : null

  const run = async (action: () => Promise<void>, text: string) => {
    setBusy(true)
    setActionError(null)
    setNotice(null)
    try {
      await action()
      setDialog(null)
      setNotice(text)
      reload()
    } catch (err) {
      setActionError(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  const saved = (text: string) => {
    setDialog(null)
    setActionError(null)
    setNotice(text)
    reload()
  }

  const filters: FilterDef[] = [
    {
      kind: 'select',
      key: 'object',
      label: tc.filterObject,
      value: objectId,
      onChange: setObjectId,
      options: [{ value: '', label: tc.allObjects }, ...(data?.objects ?? []).map((o) => ({ value: o.id, label: o.name }))],
    },
    { kind: 'toggle', key: 'inactive', label: tc.showInactive, checked: showInactive, onChange: setShowInactive },
  ]

  const runExport = async (signal: AbortSignal) => {
    await exportWorkbook({ fileName: exportFileName(tc.exportSection), sheets: [contractorsSheet(rows)], signal })
  }

  const openRow = (c: Contractor) => {
    setActionError(null)
    setOpenId(c.id)
  }

  const historyActions = (h: HistoryItem) => {
    const id = h.row.id
    const table = h.kind === 'acceptance' ? 'work_acceptances' : 'contractor_payments'
    return (
      <span className="flex flex-wrap items-center gap-2">
        <HistoryLink table={table} id={id} />
        {isAdmin &&
          (h.row.deleted_at ? (
            <Button
              variant="ghost"
              size="sm"
              loading={busy}
              icon={<RotateCcw aria-hidden className="size-4" {...icon} />}
              onClick={() =>
                void run(() => (h.kind === 'acceptance' ? restoreWorkAcceptance(id) : restoreContractorPayment(id)), t.history.restored)
              }
            >
              {t.ombor.restore}
            </Button>
          ) : (
            <>
              {/* Admin — istalgan vaqtda: qabulda hajm va izoh, to'lovda summa va izoh (RPC correct_entry) */}
              <Button variant="ghost" size="sm" icon={<PencilLine aria-hidden className="size-4" {...icon} />} onClick={() => setDialog({ kind: 'correctEntry', item: h })}>
                {t.correction.action}
              </Button>
              <Button variant="ghost" size="sm" icon={<Trash2 aria-hidden className="size-4" {...icon} />} onClick={() => setDialog({ kind: 'deleteEntry', item: h })}>
                {t.ombor.delete}
              </Button>
            </>
          ))}
      </span>
    )
  }

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={tc.title}
        description={tc.intro}
        icon={<HardHat {...icon} />}
        actions={
          <>
            <ExportButton run={runExport} />
            {canManage && (
              <Button icon={<Plus aria-hidden className="size-5" {...icon} />} onClick={() => setDialog({ kind: 'contractor', initial: null })}>
                {tc.add}
              </Button>
            )}
          </>
        }
      />
      {!canManage && <Notice tone="info">{tc.readOnly}</Notice>}
      <FilterBar label={tc.filters} filters={filters} onClear={() => {
          setObjectId('')
          setShowInactive(false)
        }} />
      {notice && <Notice tone="ok">{notice}</Notice>}
      {error && <RetryNotice message={error} onRetry={reload} />}
      {actionError && !dialog && !open && <Notice>{actionError}</Notice>}
      {!data && !error && <SkeletonRows rows={5} />}

      {sums && (
        <div className="grid gap-3 sm:grid-cols-3">
          <StatTile testId="card-accepted" icon={<HardHat {...icon} />} label={tc.cardAccepted} value={<Money value={sums.accepted} size="lg" />} hint={tc.cardAcceptedHint} />
          <StatTile testId="card-paid" icon={<Banknote {...icon} />} label={tc.cardPaid} value={<Money value={sums.paid} size="lg" />} hint={tc.cardPaidHint} />
          {isZero(sums.debt) && !isZero(sums.overpaid) ? (
            <StatTile
              testId="card-debt"
              icon={<TriangleAlert {...icon} />}
              tone="danger"
              label={tc.cardOverpaid}
              value={<Money value={sums.overpaid} size="lg" signTone={false} />}
            />
          ) : (
            <StatTile
              testId="card-debt"
              icon={<Wallet {...icon} />}
              tone={isZero(sums.debt) ? 'ok' : 'warn'}
              label={tc.cardDebt}
              value={<Money value={sums.debt} size="lg" />}
              hint={
                isZero(sums.overpaid) ? (
                  isZero(sums.debt) ? tc.cardNoDebtHint : undefined
                ) : (
                  <span className="font-semibold text-danger">{tc.cardDebtHint(formatSum(sums.overpaid))}</span>
                )
              }
            />
          )}
        </div>
      )}

      {data && (
        <DataTable
          caption={tc.title}
          rows={rows}
          rowKey={(r) => r.contractor.id}
          rowTestId="contractor-row"
          rowClassName={(r) => (r.contractor.is_active ? undefined : 'bg-canvas/60 text-muted')}
          empty={
            <EmptyState
              icon={<HardHat strokeWidth={1.5} />}
              title={objectFilter ? tc.emptyFiltered : tc.empty}
              text={canManage && !objectFilter ? tc.emptyHint : undefined}
            />
          }
          columns={[
            {
              key: 'name',
              header: tc.colContractor,
              cell: (r) => (
                <span className="flex flex-col items-start gap-0.5">
                  <span className="font-medium text-ink">{r.contractor.name}</span>
                  <span className="text-xs text-muted">
                    {[tc.kinds[r.contractor.kind], r.contractor.specialty].filter(Boolean).join(' · ')}
                  </span>
                  {!r.contractor.is_active && <Badge tone="neutral">{tc.inactive}</Badge>}
                </span>
              ),
            },
            {
              key: 'work',
              header: tc.colWork,
              cell: (r) =>
                r.agreements.length === 0 ? (
                  <span className="text-muted">{tc.noAgreements}</span>
                ) : (
                  <span className="flex flex-col text-sm">
                    {r.agreements.slice(0, 3).map((a) => (
                      <span key={a.id} className={a.status === 'yopilgan' ? 'text-muted line-through' : undefined}>
                        {a.work_name}
                      </span>
                    ))}
                    {r.agreements.length > 3 && <span className="text-xs text-muted">+{r.agreements.length - 3}</span>}
                  </span>
                ),
            },
            { key: 'accepted', header: tc.colAccepted, align: 'right', cell: (r) => <Money value={r.accepted} size="sm" /> },
            { key: 'paid', header: tc.colPaid, align: 'right', cell: (r) => <Money value={r.paid} size="sm" /> },
            { key: 'balance', header: tc.colBalance, align: 'right', cell: (r) => <ContractorBalancePill balance={r.balance} testId="balance-pill" /> },
            {
              key: 'actions',
              header: tc.colActions,
              srHeader: true,
              cell: (r) => (
                <Button variant="ghost" size="sm" onClick={() => openRow(r.contractor)}>
                  {tc.open}
                </Button>
              ),
            },
          ]}
          renderMobile={(r) => (
            <EntryRow
              kind={r.state === 'avans_ortiq' ? 'danger' : r.state === 'qarz' ? 'warn' : 'ok'}
              icon={<HardHat className="size-5" {...icon} />}
              title={r.contractor.name}
              badge={<ContractorBalancePill balance={r.balance} />}
              meta={
                <>
                  <span>{r.agreements.map((a) => a.work_name).join(', ') || tc.noAgreements}</span>
                  <span>
                    {tc.colAccepted}: <Money value={r.accepted} size="sm" />
                  </span>
                </>
              }
              onClick={() => openRow(r.contractor)}
            />
          )}
        />
      )}

      {open && !dialog && (
        <ContractorDetail
          contractor={open}
          balance={openBalance}
          agreements={openAgreements}
          acceptedQty={acceptedQty}
          history={merged}
          historyError={historyError}
          onRetryHistory={() => setHistoryKey((k) => k + 1)}
          error={actionError}
          onClose={() => {
            setOpenId(null)
            setActionError(null)
          }}
          historyActions={historyActions}
          agreementActions={
            canManage
              ? (a) => (
                  <>
                    <Button variant="ghost" size="sm" icon={<Pencil aria-hidden className="size-4" {...icon} />} onClick={() => setDialog({ kind: 'agreement', contractor: open, initial: a })}>
                      {tc.edit}
                    </Button>
                    {a.status === 'faol' ? (
                      <Button variant="ghost" size="sm" onClick={() => setDialog({ kind: 'closeAgreement', agreement: a })}>
                        {tc.closeAgreement}
                      </Button>
                    ) : (
                      <Button variant="ghost" size="sm" loading={busy} onClick={() => void run(() => setAgreementStatus(a.id, 'faol'), tc.agreementReopened)}>
                        {tc.reopenAgreement}
                      </Button>
                    )}
                  </>
                )
              : undefined
          }
          footer={
            canManage ? (
              <>
                <HistoryLink table="contractors" id={open.id} className="flex-1 sm:flex-none" />
                <Button variant="secondary" className="flex-1 sm:flex-none" icon={<Pencil aria-hidden className="size-5" {...icon} />} onClick={() => setDialog({ kind: 'contractor', initial: open })}>
                  {tc.edit}
                </Button>
                <Button
                  variant="secondary"
                  className="flex-1 sm:flex-none"
                  loading={busy}
                  onClick={() => void run(() => setContractorActive(open.id, !open.is_active), tc.saved(open.name))}
                >
                  {open.is_active ? tc.deactivate : tc.activate}
                </Button>
                <Button variant="secondary" className="flex-1 sm:flex-none" icon={<Plus aria-hidden className="size-5" {...icon} />} onClick={() => setDialog({ kind: 'agreement', contractor: open, initial: null })}>
                  {tc.addAgreement}
                </Button>
                {canAccept && (
                  <Button variant="secondary" className="flex-1 sm:flex-none" icon={<HardHat aria-hidden className="size-5" {...icon} />} onClick={() => setDialog({ kind: 'accept', contractor: open })}>
                    {tc.accept}
                  </Button>
                )}
                {canPay && (
                  <Button className="flex-1 sm:flex-none" icon={<HandCoins aria-hidden className="size-5" {...icon} />} onClick={() => setDialog({ kind: 'pay', contractor: open })}>
                    {tc.pay}
                  </Button>
                )}
              </>
            ) : (
              <HistoryLink table="contractors" id={open.id} className="flex-1 sm:flex-none" />
            )
          }
        />
      )}

      {dialog?.kind === 'contractor' && (
        <ContractorFormDialog companyId={companyId} initial={dialog.initial} onClose={() => setDialog(null)} onSaved={(name) => saved(tc.saved(name))} />
      )}
      {dialog?.kind === 'agreement' && data && (
        <AgreementFormDialog
          companyId={companyId}
          contractor={dialog.contractor}
          objects={data.objects.filter((o) => o.status === 'faol' || o.id === dialog.initial?.object_id)}
          initial={dialog.initial}
          defaultObjectId={objectFilter}
          onClose={() => setDialog(null)}
          onSaved={() => saved(tc.agreementSaved)}
        />
      )}
      {dialog?.kind === 'pay' && data && (
        <PayDialog
          contractor={dialog.contractor}
          agreements={openAgreements}
          balance={openBalance}
          defaultObjectId={objectFilter}
          onClose={() => setDialog(null)}
          onSaved={(p) => saved(tc.paySaved(dialog.contractor.name, formatSum(p.amount)))}
        />
      )}
      {dialog?.kind === 'accept' && (
        <AcceptDialog
          contractor={dialog.contractor}
          agreements={openAgreements.filter((a) => a.status === 'faol')}
          acceptedQty={acceptedQty}
          onClose={() => setDialog(null)}
          onSaved={(w) => saved(tc.acceptSaved(w.work_name ?? dialog.contractor.name))}
        />
      )}
      {dialog?.kind === 'closeAgreement' && (
        <Modal
          title={tc.closeAgreement}
          onClose={() => setDialog(null)}
          footer={
            <>
              <Button variant="secondary" onClick={() => setDialog(null)}>
                {t.common.no}
              </Button>
              <Button loading={busy} onClick={() => void run(() => setAgreementStatus(dialog.agreement.id, 'yopilgan'), tc.agreementClosed)}>
                {t.common.yes}
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-3">
            <p className="font-semibold text-ink">{dialog.agreement.work_name}</p>
            <p className="text-sm text-muted">{tc.closeConfirm}</p>
            {actionError && <Notice>{actionError}</Notice>}
          </div>
        </Modal>
      )}
      {dialog?.kind === 'correctEntry' && (
        <Modal title={t.correction.title} onClose={() => setDialog(null)}>
          <ContractorCorrectionForm
            target={
              dialog.item.kind === 'acceptance'
                ? { table: 'work_acceptances', row: dialog.item.row }
                : { table: 'contractor_payments', row: dialog.item.row }
            }
            onCancel={() => setDialog(null)}
            onDone={() => saved(t.correction.saved)}
          />
        </Modal>
      )}

      {dialog?.kind === 'deleteEntry' && (
        <Modal
          title={t.ombor.delete}
          onClose={() => setDialog(null)}
          footer={
            <>
              <Button variant="secondary" onClick={() => setDialog(null)}>
                {t.common.no}
              </Button>
              <Button
                variant="danger"
                loading={busy}
                onClick={() => {
                  const h = dialog.item
                  void run(() => (h.kind === 'acceptance' ? softDeleteWorkAcceptance(h.row.id) : softDeleteContractorPayment(h.row.id)), tc.entryDeleted)
                }}
              >
                {t.common.yes}
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-3">
            <p className="text-sm text-muted">{tc.deleteConfirm}</p>
            {actionError && <Notice>{actionError}</Notice>}
          </div>
        </Modal>
      )}
    </div>
  )
}
