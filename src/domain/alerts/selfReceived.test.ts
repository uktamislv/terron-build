import { describe, expect, it } from 'vitest'
import { isSelfReceived } from './selfReceived'

const A = '00000000-0000-0000-0000-00000000000a'
const B = '00000000-0000-0000-0000-00000000000b'

describe('isSelfReceived (qoida 2 — o‘zi tekshirmagan)', () => {
  it('xaridor kirimni o‘zi qabul qilgan → true', () => {
    expect(isSelfReceived(A, [A])).toBe(true)
    expect(isSelfReceived(A, [B, A])).toBe(true)
  })
  it('boshqa odam qabul qilgan → false', () => {
    expect(isSelfReceived(A, [B])).toBe(false)
    expect(isSelfReceived(A, [B, B])).toBe(false)
  })
  it('kirim yo‘q yoki qabul qiluvchi noma’lum (tizim) → false', () => {
    expect(isSelfReceived(A, [])).toBe(false)
    expect(isSelfReceived(A, [null])).toBe(false)
  })
  it('bo‘sh xaridor id hech kimga mos kelmaydi', () => {
    expect(isSelfReceived('', [''])).toBe(false)
    expect(isSelfReceived('', [null])).toBe(false)
  })
})
