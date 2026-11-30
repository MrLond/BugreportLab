import { Copy, Download, ExternalLink, Pencil, Search, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { api, priorities, priorityLabels, severities, statuses, type Report } from './api'
import { ExportDialog } from './export'
import type { T } from './i18n'
import { useResource } from './resource'
import { CreateButton, Empty, ErrorNotice, Heading, Loading, Modal, Status, dateLabel, scoreLabel } from './ui'

export interface Filters {
  search: string; project: string; status: string; severity: string; priority: string; min: string; max: string; sort: string;
}
const defaults: Filters = { search: '', project: '', status: '', severity: '', priority: '', min: '', max: '', sort: 'latest' }

export function filterReports(reports: Report[], filters: Filters) {
  return reports.filter(report => (
    report.content.summary.toLocaleLowerCase().includes(filters.search.trim().toLocaleLowerCase()) &&
    (!filters.project || report.project === filters.project) &&
    (!filters.status || report.status === filters.status) &&
    (!filters.severity || report.content.severity === filters.severity) &&
    (!filters.priority || report.content.priority === filters.priority) &&
    (!filters.min || report.score !== null && report.score >= Number(filters.min)) &&
    (!filters.max || report.score !== null && report.score <= Number(filters.max))
  )).sort((a, b) => {
    if (filters.sort === 'latest') return b.updated_at.localeCompare(a.updated_at)
    if (filters.sort === 'oldest') return a.updated_at.localeCompare(b.updated_at)
    if (a.score === null) return b.score === null ? 0 : 1
    if (b.score === null) return -1
    return filters.sort === 'highest' ? b.score - a.score : a.score - b.score
  })
}

export function ReportsPage({ t }: { t: T }) {
  const { data, error, reload } = useResource(() => api<Report[]>('/reports'), 'list')
  const [filters, setFilters] = useState(defaults)
  const [target, setTarget] = useState<{ report: Report; action: 'delete' | 'export' } | null>(null)
  const [failure, setFailure] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  const change = (key: keyof Filters, value: string) => setFilters(old => ({ ...old, [key]: value }))
  const projects = [...new Set(data?.map(report => report.project).filter(Boolean))].sort()
  const filtered = data ? filterReports(data, filters) : []
  const sorts = ['latest', 'oldest', 'highest', 'lowest'] as const

  async function mutate(report: Report, action: 'delete' | 'duplicate') {
    setBusy(true); setFailure(null)
    try {
      if (action === 'delete') {
        await api('/reports/' + report.id, 'DELETE')
        setTarget(null)
        reload()
      } else {
        const duplicate = await api<Report>(`/reports/${report.id}/duplicate`, 'POST')
        window.location.hash = 'edit/' + duplicate.id
      }
    } catch (error) { setFailure(error) }
    finally { setBusy(false) }
  }

  const select = (key: 'project' | 'status' | 'severity' | 'priority', options: readonly string[]) =>
    <label>{t(key)}<select value={filters[key]} onChange={event => change(key, event.target.value)}>
      <option value="">{t('all')}</option>{options.map(value =>
        <option key={value} value={value}>{key === 'status' ? t(value as typeof statuses[number]) : key === 'priority' ? priorityLabels[value] || value : value}</option>)}
    </select></label>

  return <>
    <Heading title={t('reports')} subtitle={t('reportIntro')} actions={<CreateButton t={t}/>}/>
    {error ? <ErrorNotice error={error} t={t} retry={reload}/> : !data ? <Loading t={t}/> : <>
      <div className="panel filters">
        <label className="search-control"><Search size={18}/><input aria-label={t('search')} placeholder={t('search')} value={filters.search}
          onChange={event => change('search', event.target.value)}/></label>
        {select('project', projects)}{select('status', statuses)}{select('severity', severities)}{select('priority', priorities)}
        {(['min', 'max'] as const).map((key, index) => <label key={key}>{t(index ? 'scoreMax' : 'scoreMin')}
          <input type="number" min={0} max={100} placeholder={t('noLimit')} value={filters[key]}
            onChange={event => change(key, event.target.value === '' ? '' : String(Math.max(0, Math.min(100, Number(event.target.value)))))}/></label>)}
        <label>{t('sort')}<select value={filters.sort} onChange={event => change('sort', event.target.value)}>
          {sorts.map(value => <option key={value} value={value}>{t(value)}</option>)}</select></label>
      </div>
      {!!failure && !target && <ErrorNotice error={failure} t={t}/>}
      <section className="panel reports-list" aria-label={t('allReports')}>
        {!filtered.length ? <Empty title={t(data.length ? 'noMatches' : 'noReports')}
          text={!data.length ? t('emptyHome') : undefined}>{!data.length && <CreateButton t={t}/>}</Empty> :
          filtered.map(report => <article className="history-row" key={report.id}>
            <div className="history-line"><a className="report-title" href={'#report/' + report.id}>
              <small>{report.display_id}</small><strong>{report.content.summary || t('untitled')}</strong>
            </a><div className="row-status"><Status report={report} t={t}/><strong>{scoreLabel(report.score)}</strong></div></div>
            <dl className="row-meta">
              <div><dt>{t('project')}</dt><dd>{report.project || '—'}</dd></div>
              <div><dt>{t('severity')}</dt><dd>{report.content.severity}</dd></div>
              <div><dt>{t('priority')}</dt><dd>{report.content.priority}</dd></div>
              <div><dt>{t('createdAt')}</dt><dd>{dateLabel(report.created_at)}</dd></div>
              <div><dt>{t('date')}</dt><dd>{dateLabel(report.updated_at)}</dd></div>
            </dl>
            <div className="button-row row-actions">
              <a className="button secondary small" href={'#report/' + report.id}><ExternalLink size={14}/>{t('open')}</a>
              <a className="button secondary small" href={'#edit/' + report.id}><Pencil size={14}/>{t('edit')}</a>
              <button className="button secondary small" disabled={busy} onClick={() => void mutate(report, 'duplicate')}><Copy size={14}/>{t('duplicate')}</button>
              <button className="button secondary small" onClick={() => setTarget({ report, action: 'export' })}><Download size={14}/>{t('export')}</button>
              <button className="button secondary small" onClick={() => { setFailure(null); setTarget({ report, action: 'delete' }) }}><Trash2 size={14}/>{t('delete')}</button>
            </div>
          </article>)}
      </section>
    </>}
    {target?.action === 'export' && <ExportDialog report={target.report} t={t} close={() => setTarget(null)}/>}
    {target?.action === 'delete' && <Modal title={t('delete') + ' ' + target.report.display_id} t={t} close={() => { if (!busy) setTarget(null) }}>
      <p>{t('confirmDelete')}</p>{!!failure && <ErrorNotice error={failure} t={t}/>}
      <div className="button-row modal-actions"><button className="button secondary" disabled={busy} onClick={() => setTarget(null)}>{t('cancel')}</button>
        <button className="button danger" disabled={busy} onClick={() => void mutate(target.report, 'delete')}>{t('delete')}</button></div>
    </Modal>}
  </>
}
