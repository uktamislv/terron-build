import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { draftFingerprint, nextDraftId, nextFrozen, useDraftId } from './useDraftId'

describe('nextDraftId', () => {
  let n = 0
  const make = () => `id-${++n}`

  it('birinchi urinish — o\'sha id, iz yoziladi', () => {
    expect(nextDraftId({ id: 'a', fingerprint: null }, 'x', make)).toEqual({ id: 'a', fingerprint: 'x' })
  })
  it('xatodan keyin aynan shu yozuv — o\'sha id (idempotent)', () => {
    expect(nextDraftId({ id: 'a', fingerprint: 'x' }, 'x', make)).toEqual({ id: 'a', fingerprint: 'x' })
  })
  it('xatodan keyin miqdor/material o\'zgardi — yangi id', () => {
    const next = nextDraftId({ id: 'a', fingerprint: 'x' }, 'y', make)
    expect(next.id).not.toBe('a')
    expect(next.fingerprint).toBe('y')
  })
  it('iz — tartibli, bo\'sh qiymatlar barqaror', () => {
    expect(draftFingerprint(['kirim', 'o1', null])).toBe(draftFingerprint(['kirim', 'o1', undefined]))
    expect(draftFingerprint(['kirim', 'o1', '3'])).not.toBe(draftFingerprint(['kirim', 'o1', '30']))
  })
})

describe('nextFrozen — yozuv vaqti qoralama id‘siga muzlatiladi', () => {
  it('shu id va shu sana — avvalgi qiymat; id yoki sana o‘zgarsa — yangi', () => {
    const first = nextFrozen<string | null>(null, 'a', 'kecha', 't1')
    expect(first.value).toBe('t1')
    expect(nextFrozen(first, 'a', 'kecha', 't2').value).toBe('t1')
    expect(nextFrozen(first, 'b', 'kecha', 't2').value).toBe('t2')
    expect(nextFrozen(first, 'a', 'boshqa', 't2').value).toBe('t2')
  })
})

describe('useDraftId().freeze', () => {
  it('qayta urinish — aynan o‘sha vaqt; renew() yoki maydon o‘zgarishi (yangi id) — qayta hisoblanadi', () => {
    const { result } = renderHook(() => useDraftId())
    const d = result.current
    const id1 = d.idFor('x')
    expect(d.freeze('kecha', '2026-11-06T05:00:00.000Z')).toBe('2026-11-06T05:00:00.000Z')
    // Javob yo'qoldi — qayta: o'sha id, o'sha vaqt (yangi hisob e'tiborsiz)
    expect(d.idFor('x')).toBe(id1)
    expect(d.freeze('kecha', '2026-11-06T05:00:07.000Z')).toBe('2026-11-06T05:00:00.000Z')
    // Sana o'zgardi — yangi vaqt
    expect(d.freeze('2026-11-01', '2026-11-01T05:00:09.000Z')).toBe('2026-11-01T05:00:09.000Z')
    // Asosiy maydon o'zgardi — yangi id, yangi vaqt
    const id2 = d.idFor('y')
    expect(id2).not.toBe(id1)
    expect(d.freeze('2026-11-01', '2026-11-01T05:00:10.000Z')).toBe('2026-11-01T05:00:10.000Z')
    act(() => d.renew())
    d.idFor('y')
    expect(d.freeze('2026-11-01', '2026-11-01T05:00:11.000Z')).toBe('2026-11-01T05:00:11.000Z')
    // Bugun (null) ham muzlatiladi
    expect(d.freeze('bugun', null)).toBeNull()
    // Qaytarilgan obyekt barqaror (useCallback deps uchun)
    expect(result.current).toBe(d)
  })
})
