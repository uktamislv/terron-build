import {
  hasTelegramLaunchHints,
  isMiniAppPath,
  loadTelegramSdk,
  resetTelegramSdkLoaderForTests,
  shouldLoadTelegramSdk,
  TELEGRAM_SDK_URL,
} from './sdkLoader'

function sdkScripts(): HTMLScriptElement[] {
  return Array.from(document.querySelectorAll<HTMLScriptElement>(`script[src="${TELEGRAM_SDK_URL}"]`))
}

beforeEach(() => {
  resetTelegramSdkLoaderForTests()
  for (const s of sdkScripts()) s.remove()
  delete window.Telegram
  window.sessionStorage.clear()
  window.history.replaceState(null, '', '/tg')
})

afterEach(() => {
  vi.useRealTimers()
})

describe('loadTelegramSdk — SDK faqat Mini App’da, dinamik', () => {
  it('veb panel yo‘li, Telegram belgisi yo‘q — skript qo‘shilmaydi, darhol false', async () => {
    for (const path of ['/', '/materials', '/tgx', '/requests?x=tg']) {
      window.history.replaceState(null, '', path)
      expect(hasTelegramLaunchHints('')).toBe(false)
      expect(shouldLoadTelegramSdk()).toBe(false)
      await expect(loadTelegramSdk()).resolves.toBe(false)
    }
    expect(sdkScripts()).toHaveLength(0)
  })

  it('Mini App yo‘li (/tg, /tg/...) — belgisiz ham skript yuklanadi', async () => {
    expect(isMiniAppPath('/tg')).toBe(true)
    expect(isMiniAppPath('/tg/purchase')).toBe(true)
    expect(isMiniAppPath('/tgx')).toBe(false)
    window.history.replaceState(null, '', '/tg/mine')
    const p = loadTelegramSdk()
    expect(sdkScripts()).toHaveLength(1)
    window.Telegram = { WebApp: {} as never }
    sdkScripts()[0]?.dispatchEvent(new Event('load'))
    await expect(p).resolves.toBe(true)
  })

  it('SDK allaqachon bor — true, skript qo‘shilmaydi', async () => {
    window.Telegram = { WebApp: {} as never }
    await expect(loadTelegramSdk()).resolves.toBe(true)
    expect(sdkScripts()).toHaveLength(0)
  })

  it('#tgWebAppData bor — bitta skript (bir marta), yuklangach true', async () => {
    window.history.replaceState(null, '', '/tg#tgWebAppData=query_id%3D1&tgWebAppVersion=7.0')
    const first = loadTelegramSdk()
    const second = loadTelegramSdk()
    expect(second).toBe(first)
    const scripts = sdkScripts()
    expect(scripts).toHaveLength(1)
    expect(scripts[0]?.async).toBe(true)
    window.Telegram = { WebApp: {} as never }
    scripts[0]?.dispatchEvent(new Event('load'))
    await expect(first).resolves.toBe(true)
  })

  it('sessiyada SDK parametrlari (qayta yuklash) — skript yuklanadi; xato — false va keyingi chaqiruv qayta urinadi', async () => {
    window.sessionStorage.setItem('__telegram__initParams', '{"tgWebAppData":"x"}')
    const p = loadTelegramSdk()
    sdkScripts()[0]?.dispatchEvent(new Event('error'))
    await expect(p).resolves.toBe(false)
    expect(sdkScripts()).toHaveLength(0)
    void loadTelegramSdk()
    expect(sdkScripts()).toHaveLength(1)
  })

  it('vaqt tugadi — false; keyingi chaqiruv qayta kutadi (o‘sha skript), kech load hisobga olinadi', async () => {
    vi.useFakeTimers()
    window.history.replaceState(null, '', '/tg#tgWebAppData=x')
    const p = loadTelegramSdk(1000)
    vi.advanceTimersByTime(1000)
    await expect(p).resolves.toBe(false)
    // Natija doimiy emas: yangi va'da, skript takrorlanmaydi
    const retry = loadTelegramSdk(1000)
    expect(retry).not.toBe(p)
    expect(sdkScripts()).toHaveLength(1)
    window.Telegram = { WebApp: {} as never }
    sdkScripts()[0]?.dispatchEvent(new Event('load'))
    await expect(retry).resolves.toBe(true)
  })

  it('vaqt tugagandan keyin kech load — keyingi chaqiruv darhol true', async () => {
    vi.useFakeTimers()
    const p = loadTelegramSdk(1000)
    vi.advanceTimersByTime(1000)
    await expect(p).resolves.toBe(false)
    window.Telegram = { WebApp: {} as never }
    sdkScripts()[0]?.dispatchEvent(new Event('load'))
    await expect(loadTelegramSdk(1000)).resolves.toBe(true)
    expect(sdkScripts()).toHaveLength(1)
  })
})
