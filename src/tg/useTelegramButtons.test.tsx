import { act, render } from '@testing-library/react'
import { mainButtonOwnerCount, useMainButton } from './useTelegramButtons'

const tg = vi.hoisted(() => {
  const main: Record<string, ReturnType<typeof vi.fn>> = {}
  return { main, click: null as null | (() => void), visible: false }
})

vi.mock('./telegram', () => {
  const main = tg.main
  for (const m of ['setText', 'enable', 'disable', 'showProgress', 'hideProgress', 'setParams', 'offClick']) {
    main[m] = vi.fn(() => main)
  }
  main.onClick = vi.fn((cb: () => void) => {
    tg.click = cb
    return main
  })
  main.show = vi.fn(() => {
    tg.visible = true
    return main
  })
  main.hide = vi.fn(() => {
    tg.visible = false
    return main
  })
  const app = { MainButton: main, BackButton: { show: vi.fn(), hide: vi.fn(), onClick: vi.fn(), offClick: vi.fn() } }
  return { getWebApp: () => app, haptic: { tap: vi.fn(), select: vi.fn(), success: vi.fn(), error: vi.fn() } }
})

function Owner({ text, onClick }: { text: string; onClick: () => void }) {
  useMainButton(text, onClick)
  return null
}

describe('useMainButton — bir nechta ega (round 4)', () => {
  it('yuqoridagi ega ketganda tugma yashirilmaydi: qolgan ega matnini qayta qo‘yadi va bosish unga boradi', () => {
    const first = vi.fn()
    const second = vi.fn()
    function Harness({ showSecond }: { showSecond: boolean }) {
      return (
        <>
          <Owner text="Birinchi" onClick={first} />
          {showSecond && <Owner text="Ikkinchi" onClick={second} />}
        </>
      )
    }
    const { rerender, unmount } = render(<Harness showSecond />)
    expect(mainButtonOwnerCount()).toBe(2)
    expect(tg.visible).toBe(true)
    // Ikki ega — bosish faqat yuqoridagisiga (bitta ishlovchi)
    act(() => tg.click?.())
    expect(first.mock.calls.length + second.mock.calls.length).toBe(1)

    first.mockClear()
    second.mockClear()
    tg.main.setText?.mockClear()
    rerender(<Harness showSecond={false} />)
    expect(mainButtonOwnerCount()).toBe(1)
    // Eski xatti-harakat: ikkinchisining tozalashi hide() qilardi, birinchisi esa "ko'rinadi" deb o'ylardi
    expect(tg.visible).toBe(true)
    expect(tg.main.setText).toHaveBeenLastCalledWith('Birinchi')
    act(() => tg.click?.())
    expect(first).toHaveBeenCalledTimes(1)
    expect(second).not.toHaveBeenCalled()

    unmount()
    expect(mainButtonOwnerCount()).toBe(0)
    expect(tg.visible).toBe(false)
  })

  it('pastdagi ega ketganda yuqoridagisi o‘zgarmay qoladi', () => {
    function Harness({ showFirst }: { showFirst: boolean }) {
      return (
        <>
          {showFirst && <Owner text="A" onClick={() => undefined} />}
          <Owner text="B" onClick={() => undefined} />
        </>
      )
    }
    const { rerender, unmount } = render(<Harness showFirst />)
    rerender(<Harness showFirst={false} />)
    expect(mainButtonOwnerCount()).toBe(1)
    expect(tg.visible).toBe(true)
    unmount()
    expect(tg.visible).toBe(false)
  })
})
