import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { t } from '@/i18n'
import { TelegramSwitch } from './TelegramSwitch'

const repo = vi.hoisted(() => ({ getTelegramEnabled: vi.fn(), setTelegramEnabled: vi.fn() }))
vi.mock('@/data/companiesRepo', () => repo)

const tw = t.settings.telegramSwitch

beforeEach(() => {
  repo.getTelegramEnabled.mockReset().mockResolvedValue(true)
  repo.setTelegramEnabled.mockReset().mockResolvedValue(undefined)
})

describe('TelegramSwitch', () => {
  it('admin o`chiradi: baza chaqiriladi va holat o`zgaradi', async () => {
    render(<TelegramSwitch companyId="co-1" canEdit />)
    const sw = await screen.findByRole('switch', { name: tw.toggle })
    expect(sw).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(sw)
    await waitFor(() => expect(repo.setTelegramEnabled).toHaveBeenCalledWith('co-1', false))
    expect(sw).toHaveAttribute('aria-checked', 'false')
    expect(await screen.findByText(tw.saved(false))).toBeInTheDocument()
  })

  it('o`chiq holat aniq ko`rinadi', async () => {
    repo.getTelegramEnabled.mockResolvedValue(false)
    render(<TelegramSwitch companyId="co-1" canEdit />)
    expect(await screen.findByText(tw.off)).toBeInTheDocument()
    expect(screen.getByRole('switch', { name: tw.toggle })).toHaveAttribute('aria-checked', 'false')
  })

  it('saqlash xatosi — avvalgi holat qaytadi', async () => {
    repo.setTelegramEnabled.mockRejectedValue(new Error('boom'))
    render(<TelegramSwitch companyId="co-1" canEdit />)
    const sw = await screen.findByRole('switch', { name: tw.toggle })
    fireEvent.click(sw)
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(sw).toHaveAttribute('aria-checked', 'true')
  })

  it('admin bo`lmagan — o`zgartira olmaydi', async () => {
    render(<TelegramSwitch companyId="co-1" canEdit={false} />)
    const sw = await screen.findByRole('switch', { name: tw.toggle })
    expect(sw).toBeDisabled()
    expect(screen.getByText(tw.readOnly)).toBeInTheDocument()
  })
})
