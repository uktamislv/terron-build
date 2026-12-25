// Sozlamalar → Telegram: firma bo'yicha xabarlar o'chirgichi (companies.telegram_enabled).
// O'chiq — firmadagi hech kimga bot xabari bormaydi (navbatdagi xabarlar "skipped" bo'ladi).
import { useState } from 'react'
import { BellOff, BellRing } from 'lucide-react'
import { cx, RetryNotice, SkeletonRows } from '@/components/ui'
import { getTelegramEnabled, setTelegramEnabled } from '@/data/companiesRepo'
import { t } from '@/i18n'
import { errorText } from '@/i18n/errorText'
import { useLoad } from '@/lib/useLoad'

const tw = t.settings.telegramSwitch

export function TelegramSwitch({ companyId, canEdit }: { companyId: string; canEdit: boolean }) {
  const loaded = useLoad(() => getTelegramEnabled(companyId), `telegram-enabled:${companyId}`)
  const [pending, setPending] = useState<boolean | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState<boolean | null>(null)

  if (loaded.error) return <RetryNotice message={errorText(loaded.error)} onRetry={loaded.reload} />
  if (loaded.data === null || loaded.data === undefined) return <SkeletonRows rows={1} />
  const enabled = pending ?? loaded.data

  const toggle = async () => {
    if (busy || !canEdit) return
    const next = !enabled
    setPending(next)
    setBusy(true)
    setError(null)
    setSaved(null)
    try {
      await setTelegramEnabled(companyId, next)
      setSaved(next)
    } catch (err) {
      setPending(null)
      setError(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  const Icon = enabled ? BellRing : BellOff
  return (
    <section
      aria-label={tw.title}
      className={cx('flex flex-col gap-2 rounded-xl border p-4', enabled ? 'border-line bg-paper' : 'border-warn/25 bg-warn-bg')}
    >
      <div className="flex items-start gap-3">
        <span
          aria-hidden
          className={cx(
            'inline-flex size-9 shrink-0 items-center justify-center rounded-lg',
            enabled ? 'bg-ice text-brand' : 'bg-paper text-warn',
          )}
        >
          <Icon className="size-5" strokeWidth={1.75} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-base font-semibold text-ink">{tw.title}</p>
          <p className="text-sm text-muted">{tw.text}</p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          aria-label={tw.toggle}
          disabled={busy || !canEdit}
          onClick={() => void toggle()}
          className="inline-flex min-h-11 min-w-14 shrink-0 items-center justify-center disabled:opacity-60"
        >
          <span
            aria-hidden
            className={cx(
              'relative inline-flex h-7 w-12 items-center rounded-full border transition-colors',
              enabled ? 'border-brand bg-brand' : 'border-line-strong bg-canvas',
            )}
          >
            <span
              className={cx(
                'absolute size-5 rounded-full bg-paper shadow-sm transition-transform motion-reduce:transition-none',
                enabled ? 'translate-x-6' : 'translate-x-1',
              )}
            />
          </span>
        </button>
      </div>
      <p className={cx('text-sm', enabled ? 'text-muted' : 'font-medium text-warn')} aria-live="polite">
        {saved !== null ? tw.saved(saved) : enabled ? tw.on : tw.off}
      </p>
      {!canEdit && <p className="text-sm text-muted">{tw.readOnly}</p>}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </section>
  )
}
