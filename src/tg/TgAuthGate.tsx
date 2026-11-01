import { useEffect, useState, type ReactNode } from 'react'
import { useAuth } from '@/auth/authContext'
import { ProfileErrorScreen } from '@/auth/screens'
import { Clock, Copy, ExternalLink, LoaderCircle, Monitor, Phone, RefreshCw, Send, ShieldX, WifiOff } from 'lucide-react'
import { Button, cx, FullPageSpinner, Notice, Wordmark } from '@/components/ui'
import { clearLocalSession, telegramSignIn, type TelegramSignInStatus } from '@/data/authRepo'
import { t } from '@/i18n'
import {
  botLink,
  closeApp,
  getInitData,
  haptic,
  initTelegram,
  isInsideTelegram,
  openExternalLink,
  requestContact,
  stripLaunchParamsFromUrl,
} from './telegram'
import { loadTelegramSdk, shouldLoadTelegramSdk } from './sdkLoader'

type GateState =
  | 'loading'
  | 'outside'
  | 'checking'
  | 'need_contact'
  | 'declined'
  | 'waiting'
  | 'timeout'
  | 'inactive'
  | 'invalid'
  | 'reopen'
  | 'web_only'
  | 'error'
  | 'ok'

interface Props {
  children: ReactNode
  /** Kontakt ulashilgandan keyin tg-auth qayta chaqiriladigan oraliq (ms) */
  pollIntervalMs?: number
  /** Kutishning eng ko'p davomiyligi (ms) */
  pollTimeoutMs?: number
}

/**
 * Bitta tg-auth chaqiruvi. `ok` bo'lsa AuthProvider sessiyani darhol qayta o'qiydi —
 * onAuthChange hodisasini kutib qolmaslik uchun.
 */
async function signInOnce(refreshSession: () => Promise<void>): Promise<TelegramSignInStatus> {
  const status = await telegramSignIn(getInitData())
  if (status === 'ok') {
    stripLaunchParamsFromUrl()
    await refreshSession()
  } else {
    // Server sessiyani tasdiqlamadi: begona foydalanuvchi, yoki initData eskirgan / takroriy /
    // session_mismatch ("reopen"). Amaldagi sessiya shu foydalanuvchiniki bo'lsa server uni eski
    // initData bilan ham tasdiqlaydi — demak qurilmadagi sessiya (boshqa odamniki bo'lishi mumkin)
    // ishlatilmaydi (audit 3, E1).
    await clearLocalSession().catch(() => undefined)
  }
  return status
}

/** Kirish holati ekrani: tepada brend, markazda belgi (ice/xato doira), sarlavha, matn va amallar. */
function Screen({ children, icon, tone = 'default' }: { children: ReactNode; icon?: ReactNode; tone?: 'default' | 'danger' }) {
  return (
    <div className="min-h-app mx-auto flex max-w-md flex-col bg-canvas px-5 pt-6 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
      <div className="flex items-center">
        <Wordmark className="text-[28px]" />
      </div>
      <div className="flex flex-1 flex-col items-center justify-center gap-4 py-8 text-center [&>button]:w-full [&>a]:w-full">
        {icon && (
          <span
            aria-hidden
            className={cx(
              'inline-flex size-16 items-center justify-center rounded-full [&>svg]:size-8',
              tone === 'danger' ? 'bg-danger-bg text-danger' : 'bg-ice text-brand',
            )}
          >
            {icon}
          </span>
        )}
        {children}
      </div>
    </div>
  )
}

const title = 'text-2xl leading-tight font-semibold text-ink'
const text = 'max-w-xs text-base text-muted'

/** Veb panel manzili (shu domen, "/"). */
function webPanelUrl(): string {
  return `${window.location.origin}/`
}

/** "Veb paneldan foydalaning": havola, "Ochish" (tizim brauzerida) va "Havolani nusxalash". */
function WebOnlyActions() {
  const [copied, setCopied] = useState(false)
  const url = webPanelUrl()
  const copy = async () => {
    haptic.tap()
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
    } catch {
      // Nusxalash taqiqlangan — havola ekranda ko'rinib turibdi
      setCopied(false)
    }
  }
  return (
    <div className="flex w-full flex-col gap-2">
      <p className="tabular rounded-xl border border-line bg-paper px-4 py-3 text-base font-semibold break-all text-navy" data-testid="web-panel-url">
        {url}
      </p>
      <Button size="lg" icon={<ExternalLink aria-hidden className="size-5" strokeWidth={1.75} />} onClick={() => openExternalLink(url)}>
        {t.tg.gate.webOnlyOpen}
      </Button>
      <Button size="lg" variant="secondary" icon={<Copy aria-hidden className="size-5" strokeWidth={1.75} />} onClick={() => void copy()}>
        {copied ? t.tg.gate.webOnlyCopied : t.tg.gate.webOnlyCopy}
      </Button>
      <p aria-live="polite" className="sr-only">
        {copied ? t.tg.gate.webOnlyCopied : ''}
      </p>
    </div>
  )
}

/**
 * Mini App kirishi. Har ochilganda xom initData serverda (tg-auth) tekshiriladi —
 * initDataUnsafe ga ishonilmaydi. Muvaffaqiyatda AuthProvider profilni yuklaydi.
 */
export function TgAuthGate({ children, pollIntervalMs = 2000, pollTimeoutMs = 30000 }: Props) {
  const { profile, profileError, notice, refreshSession } = useAuth()
  // Avval Telegram SDK yuklanadi (faqat Mini App'da, dinamik) — keyin window.Telegram o'qiladi
  const [state, setState] = useState<GateState>('loading')
  // SDK yuklanmagani uchun 'error' — "Qayta urinish" yuklovchini qaytadan ishga tushiradi (tg-auth emas)
  const [sdkFailed, setSdkFailed] = useState(false)
  const [sdkAttempt, setSdkAttempt] = useState(0)

  // Mini App ochilishi bilan (kirishdan oldin ham): ready(), to'liq ekran, bizning ranglarimiz — aks holda
  // kirish / kontakt ekranlari Telegram mavzusi rangida va yarim oynada ko'rinardi
  useEffect(() => {
    let alive = true
    void loadTelegramSdk().then((loaded) => {
      if (!alive) return
      initTelegram()
      if (isInsideTelegram()) {
        setSdkFailed(false)
        setState('checking')
      } else if (!loaded && shouldLoadTelegramSdk()) {
        // /tg yoki Telegram belgilari bor, lekin SDK yuklanmadi (sekin tarmoq) — qayta urinish mumkin
        setSdkFailed(true)
        setState('error')
      } else {
        // Telegram belgisi yo'q yoki SDK bor-u initData bo'sh (oddiy brauzer) — "Telegram orqali oching"
        setSdkFailed(false)
        setState('outside')
      }
    })
    return () => {
      alive = false
    }
  }, [sdkAttempt])

  const retry = () => {
    if (sdkFailed) {
      setState('loading')
      setSdkAttempt((n) => n + 1)
    } else {
      setState('checking')
    }
  }

  // Birinchi tekshiruv (va "Qayta urinish")
  useEffect(() => {
    if (state !== 'checking') return
    let active = true
    signInOnce(refreshSession)
      .then((next) => {
        if (active) setState(next)
      })
      .catch(() => {
        if (active) setState('error')
      })
    return () => {
      active = false
    }
  }, [state, refreshSession])

  // Kontakt ulashilgach: har pollIntervalMs da qayta, eng ko'pi pollTimeoutMs
  useEffect(() => {
    if (state !== 'waiting') return
    let active = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const startedAt = Date.now()
    const tick = async () => {
      // Vaqtinchalik tarmoq xatosi — kutishda davom etamiz
      const status = await signInOnce(refreshSession).catch(() => null)
      if (!active) return
      if (status && status !== 'need_contact') {
        setState(status)
        return
      }
      if (Date.now() - startedAt + pollIntervalMs > pollTimeoutMs) {
        setState('timeout')
        return
      }
      timer = setTimeout(() => void tick(), pollIntervalMs)
    }
    timer = setTimeout(() => void tick(), pollIntervalMs)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [state, pollIntervalMs, pollTimeoutMs, refreshSession])

  useEffect(() => {
    if (state === 'ok') haptic.success()
    if (state === 'inactive' || state === 'invalid' || state === 'reopen' || state === 'web_only' || state === 'timeout') haptic.error()
  }, [state])

  async function shareContact() {
    haptic.tap()
    const shared = await requestContact()
    setState(shared ? 'waiting' : 'declined')
  }

  switch (state) {
    case 'loading':
      return <FullPageSpinner label={t.tg.gate.checking} />
    case 'outside':
      return (
        <Screen icon={<Send strokeWidth={1.5} />}>
          <h1 className={title}>{t.tg.gate.outsideTitle}</h1>
          <p className={text}>{t.tg.gate.outsideText}</p>
          <a
            href={botLink()}
            className="mt-2 inline-flex min-h-13 items-center justify-center gap-2 rounded-xl bg-brand px-5 text-base font-semibold text-white"
          >
            {t.tg.gate.openBot}
          </a>
        </Screen>
      )
    case 'checking':
      return <FullPageSpinner label={t.tg.gate.checking} />
    case 'need_contact':
    case 'declined':
      return (
        <Screen icon={<Phone strokeWidth={1.5} />}>
          <h1 className={title}>{t.tg.gate.contactTitle}</h1>
          <p className={text}>{t.tg.gate.contactText}</p>
          {state === 'declined' && <Notice tone="warn" className="w-full text-left">{t.tg.gate.declined}</Notice>}
          <Button size="lg" className="mt-2" onClick={() => void shareContact()}>
            {t.tg.gate.shareContact}
          </Button>
        </Screen>
      )
    case 'waiting':
      return (
        <Screen icon={<LoaderCircle className="animate-spin" strokeWidth={1.5} />}>
          <p role="status" className={text}>
            {t.tg.gate.waiting}
          </p>
        </Screen>
      )
    case 'timeout':
      return (
        <Screen icon={<Clock strokeWidth={1.5} />}>
          <h1 className={title}>{t.tg.gate.timeoutTitle}</h1>
          <Notice tone="warn" className="w-full text-left">{t.tg.gate.timeoutText}</Notice>
          <Button size="lg" className="mt-2" onClick={() => setState('waiting')}>
            {t.common.retry}
          </Button>
          <Button size="lg" variant="secondary" onClick={() => void shareContact()}>
            {t.tg.gate.shareContact}
          </Button>
        </Screen>
      )
    case 'inactive':
      return (
        <Screen icon={<ShieldX strokeWidth={1.5} />} tone="danger">
          <h1 className={title}>{t.tg.gate.inactiveTitle}</h1>
          <p role="alert" className={text}>
            {t.tg.gate.inactive}
          </p>
          <Button size="lg" variant="secondary" className="mt-2" onClick={closeApp}>
            {t.tg.gate.closeApp}
          </Button>
        </Screen>
      )
    case 'invalid':
      return (
        <Screen icon={<ShieldX strokeWidth={1.5} />} tone="danger">
          <h1 className={title}>{t.tg.gate.invalidTitle}</h1>
          <p role="alert" className={text}>
            {t.tg.gate.invalid}
          </p>
          <Button size="lg" variant="secondary" className="mt-2" onClick={closeApp}>
            {t.tg.gate.closeApp}
          </Button>
        </Screen>
      )
    case 'reopen':
      // initData eskirgan yoki takroriy (invalid_init_data, init_data_replayed): faqat qayta ochish yordam beradi
      return (
        <Screen icon={<RefreshCw strokeWidth={1.5} />}>
          <h1 className={title}>{t.tg.gate.reopenTitle}</h1>
          <p role="alert" className={text}>
            {t.tg.gate.reopenText}
          </p>
          <Button size="lg" className="mt-2" onClick={closeApp}>
            {t.tg.gate.closeApp}
          </Button>
        </Screen>
      )
    case 'web_only':
      return (
        <Screen icon={<Monitor strokeWidth={1.5} />}>
          <h1 className={title}>{t.tg.gate.webOnlyTitle}</h1>
          <p role="alert" className={text}>
            {t.tg.gate.webOnlyText}
          </p>
          <WebOnlyActions />
          <Button size="lg" variant="ghost" onClick={closeApp}>
            {t.tg.gate.closeApp}
          </Button>
        </Screen>
      )
    case 'error':
      return (
        <Screen icon={<WifiOff strokeWidth={1.5} />} tone="danger">
          <p role="alert" className={text}>
            {t.tg.gate.error}
          </p>
          <Button size="lg" className="mt-2" onClick={retry}>
            {t.common.retry}
          </Button>
        </Screen>
      )
    case 'ok':
      if (profile) return <>{children}</>
      if (profileError) return <ProfileErrorScreen />
      // Sessiya bor, lekin profil topilmadi (nofaol / firma nofaol)
      if (notice === 'noAccess') {
        return (
          <Screen icon={<ShieldX strokeWidth={1.5} />} tone="danger">
            <h1 className={title}>{t.tg.gate.inactiveTitle}</h1>
            <p role="alert" className={text}>
              {t.tg.gate.inactive}
            </p>
            <Button size="lg" variant="secondary" className="mt-2" onClick={closeApp}>
              {t.tg.gate.closeApp}
            </Button>
          </Screen>
        )
      }
      return <FullPageSpinner />
  }
}
