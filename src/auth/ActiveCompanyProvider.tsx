import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { listCompanies, type CompanyRow } from '@/data/companiesRepo'
import { setCompanyScope } from '@/data/companyScope'
import { errorText } from '@/i18n/errorText'
import { useAuth } from './authContext'
import {
  ActiveCompanyContext,
  readStoredCompany,
  resolveActiveCompany,
  writeStoredCompany,
  type ActiveCompanyState,
} from './activeCompany'

/**
 * Veb panel: faol firma. super_admin — tanlangan firma (localStorage'da saqlanadi, standart — o'z firmasi),
 * ro'yxat so'rovlari shu firma bo'yicha filtrlanadi (`setCompanyScope`). Boshqa rollar — o'z firmasi, filtr yo'q.
 */
export function ActiveCompanyProvider({ children }: { children: ReactNode }) {
  const { profile } = useAuth()
  const isSuper = profile?.role === 'super_admin'
  const profileId = profile?.id ?? null
  const own = profile?.company_id ?? ''
  const [stored, setStored] = useState<{ profileId: string | null; companyId: string | null }>(() => ({
    profileId,
    companyId: isSuper && profileId ? readStoredCompany(profileId) : null,
  }))
  const [companies, setCompanies] = useState<CompanyRow[] | null>(null)
  const [companiesError, setCompaniesError] = useState<string | null>(null)
  // Hozirgina tanlangan, lekin joriy ro'yxatda hali yo'q firma (masalan yangi yaratilgan) — ro'yxat qayta
  // yuklanguncha ishoniladi; aks holda bir lahzaga o'z firmasiga qaytib ketardi
  const [trusted, setTrusted] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const [switchCount, setSwitchCount] = useState(0)

  // Boshqa foydalanuvchi kirdi — uning saqlangan tanlovi
  const current = stored.profileId === profileId ? stored.companyId : isSuper && profileId ? readStoredCompany(profileId) : null
  const companyId = isSuper ? resolveActiveCompany(current, own, companies, trusted) : own

  // Render paytida (bolalar effektlaridan oldin): ro'yxat so'rovlari birinchi yuklanishdayoq to'g'ri firma
  // bo'yicha. Qiymat idempotent — qayta render xavfsiz. Effekt cleanup'ida tozalanmaydi: React avval barcha
  // cleanup'larni, keyin bolalar effektlarini ishga tushiradi — oraliqda so'rov filtrsiz ketib qolardi.
  // Keyingi kirishda (boshqa foydalanuvchi) provider qiymatni qayta o'rnatadi.
  setCompanyScope(isSuper && companyId ? companyId : null)

  useEffect(() => {
    if (!isSuper) return
    let alive = true
    listCompanies()
      .then((list) => {
        if (!alive) return
        setCompanies(list)
        setCompaniesError(null)
        // Yangi ro'yxat (tanlovdan keyin so'ralgan) — endi ro'yxatning o'zi hal qiladi
        setTrusted(null)
      })
      .catch((err: unknown) => alive && setCompaniesError(errorText(err)))
    return () => {
      alive = false
    }
  }, [isSuper, reloadKey])

  const setCompanyId = useCallback(
    (id: string) => {
      if (!isSuper || !profileId) return
      writeStoredCompany(profileId, id)
      setStored({ profileId, companyId: id })
      setSwitchCount((n) => n + 1)
      if (!companies?.some((c) => c.id === id)) {
        setTrusted(id)
        setReloadKey((k) => k + 1)
      }
    },
    [isSuper, profileId, companies],
  )
  const reloadCompanies = useCallback(() => setReloadKey((k) => k + 1), [])

  const value = useMemo<ActiveCompanyState>(
    () => ({
      companyId,
      canSwitch: isSuper,
      companies: companies ?? [],
      companiesError,
      setCompanyId,
      switchCount,
      reloadCompanies,
    }),
    [companyId, isSuper, companies, companiesError, setCompanyId, switchCount, reloadCompanies],
  )

  return <ActiveCompanyContext.Provider value={value}>{children}</ActiveCompanyContext.Provider>
}
