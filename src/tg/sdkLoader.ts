// Telegram WebApp SDK faqat Mini App'da (/tg) yuklanadi — veb panelda (admin) tashqi skript yo'q va CSP'da
// telegram.org faqat /tg yo'llarida ruxsat etilgan (public/_headers).
//
// SDK ishga tushirish parametrlarini (`#tgWebAppData=…`) yuklanish paytida URL'dan o'qiydi. Shuning uchun:
//  * URL hash'i shu modul baholanganda (router hali URL'ni o'zgartirmasdan) eslab qolinadi va skript qo'shilishidan
//    oldin hash yo'qolgan bo'lsa — qaytariladi (kirishdan keyin `stripLaunchParamsFromUrl` baribir olib tashlaydi);
//  * yo'l /tg bilan boshlanadi (Mini App manzili https://<domen>/tg) yoki Telegram belgisi bor — skript yuklanadi;
//  * aks holda (veb panel, oddiy brauzer, testlar) — skript yuklanmaydi, darhol `false`.

export const TELEGRAM_SDK_URL = 'https://telegram.org/js/telegram-web-app.js'
/** Skript shuncha vaqtda yuklanmasa — `false` (keyingi chaqiruv qayta kutadi). */
export const TELEGRAM_SDK_TIMEOUT_MS = 10_000

const launchHash = typeof window === 'undefined' ? '' : window.location.hash
let pending: Promise<boolean> | null = null
/** Qo'shilgan (hali xato bermagan) skript — vaqt tugagandan keyin ham qoladi: kech `load` ham hisobga olinadi. */
let script: HTMLScriptElement | null = null
let scriptLoaded = false

function sdkReady(): boolean {
  return Boolean(window.Telegram?.WebApp)
}

/** Sahifa Telegram ichida ochilganga o'xshaydimi (ishonch emas — faqat skriptni yuklash kerakligini bilish uchun). */
export function hasTelegramLaunchHints(hash: string = launchHash): boolean {
  if (hash.includes('tgWebApp') || window.location.hash.includes('tgWebApp') || window.location.search.includes('tgWebApp')) {
    return true
  }
  // SDK avvalgi yuklanishda parametrlarni sessiyada saqlagan (sahifa qayta yuklandi, hash olib tashlangan)
  try {
    if (window.sessionStorage.getItem('__telegram__initParams')) return true
  } catch {
    // sessionStorage taqiqlangan — boshqa belgilar bo'yicha
  }
  // Mobil/desktop Telegram klientlari — TelegramWebviewProxy; web.telegram.org — iframe ichida
  if ('TelegramWebviewProxy' in window) return true
  try {
    return window.parent !== window
  } catch {
    return true
  }
}

/** Mini App yo'li: /tg yoki /tg/... (/tgx emas). */
export function isMiniAppPath(pathname: string = window.location.pathname): boolean {
  return pathname === '/tg' || pathname.startsWith('/tg/')
}

/** SDK yuklanishi kerakmi: Mini App yo'li yoki Telegram belgilari. Veb panel yo'llarida (belgisiz) — yo'q. */
export function shouldLoadTelegramSdk(): boolean {
  return isMiniAppPath() || hasTelegramLaunchHints()
}

/** Router hash'ni tushirib yuborgan bo'lsa — Telegram parametrlarini qaytarish (SDK ularni URL'dan o'qiydi). */
function restoreLaunchHash(): void {
  if (!launchHash.includes('tgWebApp') || window.location.hash.includes('tgWebApp')) return
  const { pathname, search } = window.location
  window.history.replaceState(window.history.state, '', pathname + search + launchHash)
}

/** Skriptni bir marta qo'shadi; xato bo'lsa olib tashlanadi (keyingi urinish yangisini qo'shadi). */
function ensureScript(): HTMLScriptElement {
  if (script) return script
  const el = document.createElement('script')
  el.src = TELEGRAM_SDK_URL
  el.async = true
  el.addEventListener('load', () => {
    scriptLoaded = true
  })
  el.addEventListener('error', () => {
    el.remove()
    if (script === el) script = null
  })
  script = el
  scriptLoaded = false
  document.head.appendChild(el)
  return el
}

/**
 * SDK'ni yuklaydi. `true` — `window.Telegram.WebApp` tayyor; `false` — yuklash kerak emas (veb panel),
 * skript xato berdi yoki vaqt tugadi. Bir vaqtdagi chaqiruvlar bitta va'dani oladi. `false` dan keyingi
 * chaqiruv qayta urinadi: xatoda — yangi skript, vaqt tugaganda — o'sha skriptni yana kutadi (kech `load`
 * kelsa `window.Telegram` tayyor bo'ladi va keyingi chaqiruv darhol `true`).
 */
export function loadTelegramSdk(timeoutMs: number = TELEGRAM_SDK_TIMEOUT_MS): Promise<boolean> {
  if (sdkReady()) return Promise.resolve(true)
  if (pending) return pending
  if (!shouldLoadTelegramSdk()) return Promise.resolve(false)
  restoreLaunchHash()
  const el = ensureScript()
  // Skript yuklangan, lekin SDK paydo bo'lmadi — kutishdan foyda yo'q
  if (scriptLoaded) return Promise.resolve(false)
  const attempt: Promise<boolean> = new Promise<boolean>((resolve) => {
    let settled = false
    const onLoad = () => finish(true)
    const onError = () => finish(false)
    const finish = (ok: boolean) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      el.removeEventListener('load', onLoad)
      el.removeEventListener('error', onError)
      // Natija doimiy emas — keyingi chaqiruv holatni qaytadan tekshiradi
      if (pending === attempt) pending = null
      resolve(ok && sdkReady())
    }
    const timer = setTimeout(() => finish(false), timeoutMs)
    el.addEventListener('load', onLoad)
    el.addEventListener('error', onError)
  })
  pending = attempt
  return attempt
}

/** Faqat testlar uchun: yuklovchi holatini tozalash. */
export function resetTelegramSdkLoaderForTests(): void {
  pending = null
  script = null
  scriptLoaded = false
}
