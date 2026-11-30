import { Copy, Download } from 'lucide-react'
import { useState } from 'react'
import { api, ApiError, request, telegram, type Report } from './api'
import type { T } from './i18n'
import { ErrorNotice, Modal } from './ui'

export function ExportDialog({ report, t, close, reviewId }: { report: Report; t: T; close: () => void; reviewId?: number }) {
  const [format, setFormat] = useState('md')
  const [include, setInclude] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const [manual, setManual] = useState('')
  const query = new URLSearchParams({ fmt: format, include: String(include), review_id: String(reviewId ?? 0) })

  async function run(copy: boolean) {
    setBusy(true); setError(null); setCopied(false); setManual('')
    const filename = report.display_id + '.' + format
    try {
      const webapp = telegram()
      if (!copy && webapp?.initData && webapp.downloadFile && webapp.isVersionAtLeast('8.0')) {
        try {
          const link = await api<{ url: string }>(`/reports/${report.id}/export-link?${query}`, 'POST')
          webapp.downloadFile({ url: link.url, file_name: filename })
          return
        } catch (failure) {
          if (!(failure instanceof ApiError) || failure.code !== 'download_unavailable') throw failure
        }
      }
      const response = await request(`/reports/${report.id}/export?${query}`)
      if (copy) {
        const text = await response.text()
        try {
          await navigator.clipboard.writeText(text)
          setCopied(true)
        } catch {
          setManual(text)
          setError(new ApiError('clipboard_error'))
        }
      } else {
        const url = URL.createObjectURL(await response.blob())
        const anchor = document.createElement('a')
        anchor.href = url
        anchor.download = filename
        document.body.append(anchor)
        anchor.click()
        anchor.remove()
        window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
      }
    } catch (failure) { setError(failure) }
    finally { setBusy(false) }
  }

  return <Modal title={t('exportTitle')} close={close} t={t}>
    <div className="segments" role="group" aria-label={t('exportTitle')}>
      {([['md', 'Markdown'], ['txt', 'TXT'], ['json', 'JSON']]).map(([value, label]) =>
        <button key={value} aria-pressed={format === value} onClick={() => { setFormat(value); setManual(''); setCopied(false) }}>{label}</button>)}
    </div>
    <label className="check-label"><input type="checkbox" disabled={report.score === null} checked={include} onChange={event => {
      setInclude(event.target.checked); setManual(''); setCopied(false)
    }}/>{t('include')}</label>
    {!!error && <ErrorNotice t={t} error={error}/>}
    {manual && <textarea className="export-fallback" rows={7} value={manual} readOnly onFocus={event => event.target.select()} aria-label={t('exportTitle')}/>}
    <div className="button-row modal-actions">
      <button disabled={busy} className="button secondary" onClick={() => void run(true)}><Copy size={16}/>{t(copied ? 'copied' : 'copy')}</button>
      <button disabled={busy} className="button primary" onClick={() => void run(false)}><Download size={16}/>{t('download')}</button>
    </div>
  </Modal>
}
