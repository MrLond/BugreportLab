import { AlertCircle, Bug, ChevronRight, Download, FileText, LoaderCircle, Plus, X } from 'lucide-react'
import { useEffect, useId, useRef, type ReactNode } from 'react'
import { ApiError, type Report } from './api'
import { strings, type Key, type T } from './i18n'

export const dateLabel = (value: string) => new Intl.DateTimeFormat(document.documentElement.lang || "ru", {
  day: 'numeric', month: 'short', year: 'numeric',
}).format(new Date(value))
export const dateTimeLabel = (value: string) => new Intl.DateTimeFormat(document.documentElement.lang || "ru", {
  dateStyle: 'medium', timeStyle: 'short',
}).format(new Date(value))
export const scoreLabel = (value: number | null) => value === null ? '—' : String(value)
export const deltaLabel = (value: number | null) => value === null ? '—' : value > 0 ? '+' + value : String(value)

export function Brand() {
  return <a className="brand" href="#home"><span className="brand-mark"><Bug size={20}/></span>
    <span>BugReport <span className="brand-lab">Lab</span></span></a>
}

export function CreateButton({ t }: { t: T }) {
  return <a href="#new" className="button primary"><Plus size={17}/>{t('newReport')}</a>
}

export function Heading({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return <header className="page-heading"><div><h1>{title}</h1>{subtitle && <p>{subtitle}</p>}</div>{actions}</header>
}

export function Status({ report, t }: { report: Report; t: T }) {
  return <span className={'status status-' + report.status.toLowerCase().replaceAll(' ', '-')}><span/>{t(report.status)}</span>
}

export function Metric({ icon, label, value, suffix }: { icon: ReactNode; label: string; value: ReactNode; suffix?: string }) {
  return <article className="metric panel"><span className="metric-icon">{icon}</span>
    <div className="metric-label">{label}</div>
    <div className="metric-value">{value}{suffix && <small>{suffix}</small>}</div>
  </article>
}

export function Empty({ title, text, children }: { title: string; text?: string; children?: ReactNode }) {
  return <div className="empty"><span className="empty-icon"><FileText size={25}/></span><strong>{title}</strong>
    {text && <p>{text}</p>}{children}</div>
}

export function errorLabel(error: unknown, t: T) {
  const code = error instanceof ApiError ? error.code : 'generic'
  if (code === 'validation' && error instanceof ApiError) {
    const names = [...new Set(error.details?.fields?.map(item => item.field.split('.').filter(part => part !== 'content')[0])
      .filter((name): name is Key => name in strings))]
    if (names.length) return t('validation') + ' (' + names.map(t).join(', ') + ')'
  }
  return t(Object.hasOwn(strings, code) ? code as Key : 'generic')
}

export function ErrorNotice({ error, t, retry }: { error: unknown; t: T; retry?: () => void }) {
  return <div role="alert" className="notice error"><AlertCircle size={19}/><span>{errorLabel(error, t)}</span>
    {retry && <button className="button secondary small" onClick={retry}>{t('retry')}</button>}</div>
}

export function Loading({ t, message }: { t: T; message?: string }) {
  return <div role="status" className="loading"><LoaderCircle size={20} className="spin"/>{message || t('loading')}</div>
}

export function Modal({ title, t, close, children }: { title: string; t: T; close: () => void; children: ReactNode }) {
  const heading = useId()
  const element = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = element.current!
    if (!dialog.open) dialog.showModal()
    return () => { if (dialog.open) dialog.close() }
  }, [])
  return <dialog ref={element} aria-labelledby={heading} onCancel={event => { event.preventDefault(); close() }}>
    <div className="dialog-heading"><h2 id={heading}>{title}</h2><button className="icon-button" type="button" aria-label={t('close')} onClick={close}><X size={19}/></button></div>
    {children}
  </dialog>
}

export function ExportButton({ t, onClick }: { t: T; onClick: () => void }) {
  return <button className="button secondary" onClick={onClick}><Download size={16}/>{t('export')}</button>
}

export function AllReports({ t }: { t: T }) {
  return <a href="#reports" className="text-action">{t('allReports')}<ChevronRight size={16}/></a>
}
