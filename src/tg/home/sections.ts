// Bosh ekran "Bo'limlar" havolalari (sof): qo'shimcha bo'limlar va pastki menyuga sig'magan bandlar.
import { tgExtraFor, tgOverflowFor, type Role, type TgExtraKey, type TgNavKey } from '@/domain/roles'
import { t } from '@/i18n'
import { tgNavItems } from '../nav'

export interface SectionLink {
  key: TgExtraKey | TgNavKey
  to: string
  label: string
  hint?: string
}

const EXTRA: Record<TgExtraKey, Omit<SectionLink, 'key'>> = {
  stock: { to: '/tg/stock', label: t.tg.stock.title, hint: t.tg.stock.hint },
  approvals: { to: '/tg/approvals', label: t.tg.approvals.title, hint: t.tg.approvals.hint },
  work: { to: '/tg/work', label: t.contractors.tg.workTitle, hint: t.contractors.tg.workHint },
  contractor_pay: { to: '/tg/contractor-pay', label: t.contractors.tg.payTitle, hint: t.contractors.tg.payHint },
}

/** Ustalar bo'limlari — prorab bosh ekranida katta plitkalar (WorkerHome), "Bo'limlar" da takrorlanmaydi. */
export const CONTRACTOR_EXTRAS: readonly TgExtraKey[] = ['work', 'contractor_pay']

export function extraLink(key: TgExtraKey): SectionLink {
  return { key, ...EXTRA[key] }
}

export function homeSectionLinks(role: Role, exclude: readonly TgExtraKey[] = []): SectionLink[] {
  return [
    ...tgExtraFor(role)
      .filter((key) => !exclude.includes(key))
      .map((key): SectionLink => ({ key, ...EXTRA[key] })),
    ...tgOverflowFor(role).map((key): SectionLink => ({ key, to: tgNavItems[key].to, label: tgNavItems[key].label })),
  ]
}
