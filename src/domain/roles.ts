// Rollar, menyu bandlari va UI ruxsatlari — sof funksiyalar (React'siz).
// Manba: docs/auth-design.md ("Rollar va menyu") va docs/db-design.md ("Kirish matritsasi").
// MUHIM: `can()` faqat UI qulayligi uchun (tugmani ko'rsatish/yashirish). Xavfsizlik — RLS'da.

export type Role =
  | 'super_admin'
  | 'admin'
  | 'direktor'
  | 'buxgalter'
  | 'taminotchi'
  | 'prorab'
  | 'omborchi'
  | 'haydovchi'
  | 'tekshiruvchi'

export const ROLES: readonly Role[] = Object.freeze([
  'super_admin',
  'admin',
  'direktor',
  'buxgalter',
  'taminotchi',
  'prorab',
  'omborchi',
  'haydovchi',
  'tekshiruvchi',
] as const)

export function isRole(x: unknown): x is Role {
  return typeof x === 'string' && (ROLES as readonly string[]).includes(x)
}

export type WebNavKey =
  | 'dashboard'
  | 'materials'
  | 'movements'
  | 'purchases'
  | 'cash'
  | 'estimates'
  | 'requests'
  | 'alerts'
  | 'history'
  | 'users'
  | 'objects'
  | 'settings'
  // Audit 3: firmalar ro'yxati va yangi firma — faqat tizim egasi
  | 'companies'
  // Ustalar (docs/contractors-design.md)
  | 'contractors'

export type TgNavKey = 'home' | 'movement' | 'purchase' | 'request' | 'inventory' | 'mine'

/** Mini App qo'shimcha bo'limlari (pastki menyuda emas — bosh ekrandan ochiladi). */
export type TgExtraKey = 'stock' | 'approvals' | 'work' | 'contractor_pay'

/** Pastki menyuda ko'pi bilan shuncha band (telefon kengligi). */
export const TG_BOTTOM_MAX = 5

/** Barcha veb bandlar — barqaror tartib (yon menyudagi tartib). */
const WEB_ORDER: readonly WebNavKey[] = [
  'dashboard',
  'materials',
  'movements',
  'purchases',
  'cash',
  // Ustalar: kelishuv, qabul, to'lov va balans
  'contractors',
  'estimates',
  'requests',
  'alerts',
  'history',
  'users',
  'objects',
  // Batch 11: firma sozlamalari va xatolik xabarlari — faqat admin, super_admin
  'settings',
  'companies',
]

/** Barcha Mini App bandlar — barqaror tartib (pastki menyudagi tartib). */
const TG_ORDER: readonly TgNavKey[] = ['home', 'movement', 'purchase', 'request', 'inventory', 'mine']

const WEB_NAV: Record<Role, readonly WebNavKey[]> = {
  super_admin: WEB_ORDER,
  admin: WEB_ORDER.filter((k) => k !== 'companies'),
  direktor: ['dashboard', 'movements', 'purchases', 'cash', 'contractors', 'estimates', 'requests', 'alerts', 'history'],
  buxgalter: ['dashboard', 'materials', 'movements', 'purchases', 'cash', 'contractors', 'estimates', 'alerts'],
  // Audit 3: ta'minotchi o'z podotchetini ko'radi (faqat o'z qatorlari — cash_advances / cash_balances RLS)
  taminotchi: ['dashboard', 'materials', 'purchases', 'cash', 'requests'],
  // Prorab: smeta (faqat ko'rish) va norma sarfi
  prorab: ['dashboard', 'movements', 'estimates', 'requests'],
  omborchi: ['dashboard', 'movements'],
  haydovchi: [],
  // Ko'r-ko'rona sanash: tekshiruvchi qoldiq va harakatlarni ko'rmaydi (Batch 8)
  tekshiruvchi: ['dashboard'],
}

const TG_NAV: Record<Role, readonly TgNavKey[]> = {
  super_admin: ['home', 'movement', 'purchase', 'request', 'inventory', 'mine'],
  admin: ['home', 'movement', 'purchase', 'request', 'inventory', 'mine'],
  direktor: ['home', 'mine'],
  buxgalter: ['mine'],
  taminotchi: ['purchase', 'mine'],
  prorab: ['home', 'movement', 'purchase', 'request', 'mine'],
  omborchi: ['home', 'movement', 'mine'],
  haydovchi: ['purchase', 'mine'],
  tekshiruvchi: ['inventory', 'mine'],
}

function ordered<K>(order: readonly K[], allowed: readonly K[]): K[] {
  return order.filter((k) => allowed.includes(k))
}

/** Veb yon menyu bandlari (yangi massiv; tartib `WEB_ORDER` bo'yicha). */
export function webNavFor(role: Role): WebNavKey[] {
  return ordered(WEB_ORDER, WEB_NAV[role] ?? [])
}

/** Mini App'da rolga ochiq bandlar (yangi massiv; tartib `TG_ORDER` bo'yicha). */
export function tgNavFor(role: Role): TgNavKey[] {
  return ordered(TG_ORDER, TG_NAV[role] ?? [])
}

/** 5 tadan ko'p bo'lsa — pastki menyudan birinchi navbatda shu bandlar bosh ekranga o'tadi. */
const TG_BOTTOM_OVERFLOW: readonly TgNavKey[] = ['inventory', 'request', 'purchase']

/**
 * Pastki menyu bandlari (≤ `TG_BOTTOM_MAX`). Sig'maganlari (`tgOverflowFor`) bosh ekrandagi
 * "Bo'limlar" blokidan ochiladi — ruxsat `tgNavFor` bo'yicha o'zgarmaydi.
 */
export function tgBottomNavFor(role: Role): TgNavKey[] {
  const all = tgNavFor(role)
  const hidden = new Set<TgNavKey>()
  for (const key of TG_BOTTOM_OVERFLOW) {
    if (all.length - hidden.size <= TG_BOTTOM_MAX) break
    // "Bosh" bo'lmasa, sig'magan bandni ochadigan joy yo'q — yashirilmaydi
    if (all.includes(key) && all.includes('home')) hidden.add(key)
  }
  return all.filter((k) => !hidden.has(k))
}

/** Pastki menyuga sig'magan bandlar (bosh ekranda havola sifatida). */
export function tgOverflowFor(role: Role): TgNavKey[] {
  const bottom = tgBottomNavFor(role)
  return tgNavFor(role).filter((k) => !bottom.includes(k))
}

const TG_EXTRA: Record<Role, readonly TgExtraKey[]> = {
  super_admin: ['stock', 'approvals', 'work', 'contractor_pay'],
  admin: ['stock', 'approvals', 'work', 'contractor_pay'],
  direktor: ['stock'],
  buxgalter: [],
  taminotchi: [],
  // Ustalar: "Ish qabul" va "Ustaga pul" (biriktirilgan obyektlar — RLS)
  prorab: ['stock', 'work', 'contractor_pay'],
  omborchi: ['stock'],
  haydovchi: [],
  // Ko'r-ko'rona sanash: tekshiruvchi qoldiqni ko'rmaydi
  tekshiruvchi: [],
}

/** Bosh ekrandan ochiladigan qo'shimcha bo'limlar: "Qoldiq", "So'rovlarni tasdiqlash". */
export function tgExtraFor(role: Role): TgExtraKey[] {
  return [...(TG_EXTRA[role] ?? [])]
}

export type Action =
  | 'manage_users'
  | 'manage_objects'
  | 'manage_catalog'
  | 'issue_cash'
  | 'create_purchase'
  | 'create_movement'
  | 'create_request'
  | 'approve_request'
  | 'mark_request_purchased'
  | 'manage_transfers'
  | 'apply_inventory'
  | 'run_inventory'
  | 'view_audit'
  | 'view_alerts'
  | 'manage_alerts'
  | 'restore_records'
  | 'manage_estimates'
  | 'create_expense'
  | 'manage_expense_categories'
  // Ustalar (docs/contractors-design.md, 3-bo'lim)
  | 'manage_contractors'
  | 'accept_work'
  | 'pay_contractor'

const ADMINS: readonly Role[] = ['super_admin', 'admin']

/** docs/db-design.md kirish matritsasidagi "qo'shish"/"o'zgartirish" ustunlari asosida. */
const ACTIONS: Record<Action, readonly Role[]> = {
  manage_users: ADMINS, // profiles: admin
  manage_objects: ADMINS, // objects, object_members: admin
  manage_catalog: ADMINS, // materials, material_units, material_aliases, suppliers: admin
  issue_cash: [...ADMINS, 'buxgalter'], // cash_advances: admin, buxgalter
  create_purchase: [...ADMINS, 'taminotchi', 'prorab', 'haydovchi'], // purchases insert
  create_movement: [...ADMINS, 'prorab', 'omborchi'], // movements insert (kirim/chiqim)
  create_request: [...ADMINS, 'prorab'], // material_requests insert
  approve_request: ADMINS, // material_requests: kutilmoqda → tasdiqlandi | rad (Batch 8: faqat admin, decision_note)
  mark_request_purchased: [...ADMINS, 'taminotchi'], // material_requests: tasdiqlandi → xarid_qilindi (+ purchase_id)
  manage_transfers: ADMINS, // veb: o'tkazmani bekor qilish (cancel_transfer)
  apply_inventory: ADMINS, // apply_inventory_adjustments — qoldiqni tuzatish
  run_inventory: [...ADMINS, 'tekshiruvchi'], // inventory_counts insert
  view_audit: [...ADMINS, 'direktor'], // audit_log select
  view_alerts: [...ADMINS, 'direktor', 'buxgalter'], // alerts select
  manage_alerts: ADMINS, // alerts update (Ko'rildi / Yopish)
  restore_records: ADMINS, // deleted_at -> null (restore_admin_only)
  manage_estimates: [...ADMINS, 'buxgalter'], // estimates, estimate_items: import va joriy qilish
  create_expense: [...ADMINS, 'buxgalter', 'taminotchi', 'prorab', 'haydovchi'], // expenses insert (payer_id = o'zi)
  manage_expense_categories: ADMINS, // expense_categories: admin
  manage_contractors: [...ADMINS, 'buxgalter'], // contractors, contractor_agreements: admin, buxgalter
  accept_work: [...ADMINS, 'prorab'], // work_acceptances insert (biriktirilgan obyekt, faol kelishuv)
  pay_contractor: [...ADMINS, 'buxgalter', 'prorab'], // contractor_payments insert (prorab — o'z nomidan)
}

export function can(role: Role, action: Action): boolean {
  return ACTIONS[action]?.includes(role) ?? false
}

/**
 * Podotchetni butun firma bo'yicha ko'radigan rollar (cash_balances / cash_advances RLS bilan bir xil).
 * Qolganlari (masalan ta'minotchi) — faqat o'zinikini.
 */
export const CASH_COMPANY_WIDE_ROLES: readonly Role[] = ['super_admin', 'admin', 'direktor', 'buxgalter']

/** Himoyalangan profil rollari (docs/audit-fixes.md B2, `profile_protected`). */
export const PROTECTED_PROFILE_ROLES: readonly Role[] = ['admin', 'direktor']

/**
 * Admin (super_admin emas) admin/direktor profilining rolini, telefonini va faolligini o'zgartira
 * olmaydi — o'zinikini ham. UI shu holda bu boshqaruvlarni yashiradi (server ham rad etadi).
 */
export function isProtectedProfile(actorRole: Role, targetRole: Role): boolean {
  return actorRole !== 'super_admin' && PROTECTED_PROFILE_ROLES.includes(targetRole)
}
