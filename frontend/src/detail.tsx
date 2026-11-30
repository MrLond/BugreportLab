import { ArrowLeft, GitCompareArrows, History, Pencil, RefreshCw, Sparkles } from 'lucide-react'
import { useState } from 'react'
import { ApiError, api, priorityLabels, type Attachment, type Content, type ReportDetail, type Review, type Version } from './api'
import { openAttachment } from './editor'
import { ExportDialog } from './export'
import type { T } from './i18n'
import { Empty, ErrorNotice, ExportButton, Heading, Loading, Modal, Status, dateTimeLabel, deltaLabel } from './ui'

const fields: (keyof Content)[] = ['summary', 'project', 'environment', 'preconditions', 'steps',
  'actual', 'expected', 'severity', 'priority', 'reproducibility', 'additional']
const formatted = (value: Content[keyof Content]) => Array.isArray(value) ? value.map((item, i) => (i + 1) + '. ' + item).join('\n') : value

function ContentView({ content, files = [], reportId, t, onError }: {
  content: Content; files?: Attachment[]; reportId: number; t: T; onError: (error: unknown) => void;
}) {
  return <dl className="content-grid">
    {fields.map(key => <div key={key}><dt>{t(key)}</dt><dd>{(key === 'priority' ? priorityLabels[content.priority] : null) || formatted(content[key]) || '—'}</dd></div>)}
    <div><dt>{t('attachments')}</dt><dd>{files.length ? files.map(file => <button key={file.id} className="text-action"
      onClick={() => void openAttachment(reportId, file.id).catch(onError)}>{file.original_filename}</button>) : '—'}</dd></div>
  </dl>
}

function Feedback({ values, title }: { values: string[]; title: string }) {
  return <div className="feedback"><h3>{title}</h3>
    {values.length ? <ul>{values.map((value, i) => <li key={i}>{value}</li>)}</ul> : <p className="muted">—</p>}</div>
}

export function ReviewPanel({ review, t }: { review: Review; t: T }) {
  const grade = review.score < 40 ? 'quality0' : review.score < 60 ? 'quality1' : review.score < 75 ?
    'quality2' : review.score < 90 ? 'quality3' : 'quality4'
  return <>
    <section className="panel review-summary">
      <div className="score-ring">
        <svg viewBox="0 0 112 112" aria-hidden="true"><circle cx="56" cy="56" r="49"/>
          <circle className="ring-fill" cx="56" cy="56" r="49" pathLength={100} strokeDasharray={`${review.score} 100`}/></svg>
        <div><strong>{review.score}</strong><small>/ 100</small></div>
      </div>
      <div><span className="eyebrow">{t('results')}</span><h2>{t(grade)}</h2><p>{review.summary}</p>
        <small className="muted">{review.model_name} · {t('rubric')} {review.rubric_version} · {dateTimeLabel(review.created_at)}</small></div>
    </section>
    <section className="panel section-gap"><div className="panel-heading"><h2>{t('breakdown')}</h2></div>
      <div className="panel-body criteria-list">{review.criteria.map(criterion => <details key={criterion.key}>
        <summary><span>{t(`criterion_${criterion.key}`)}</span><strong>{criterion.score} / {criterion.max_score}</strong></summary>
        <progress aria-label={t(`criterion_${criterion.key}`)} value={criterion.score} max={criterion.max_score}/>
        <p>{criterion.explanation}</p><Feedback title={t('issues')} values={criterion.issues}/>
        <Feedback title={t('recommendations')} values={criterion.recommendations}/>
      </details>)}</div></section>
    <section className="panel panel-body section-gap feedback-grid">
      <Feedback values={review.strengths} title={t('strengths')}/><Feedback values={review.issues} title={t('issues')}/>
      <Feedback values={review.recommendations} title={t('recommendations')}/><Feedback values={review.uncertainty} title={t('uncertainty')}/>
      <div className="full-width"><h3>{t('suggested')}</h3>
        {([['severity', review.suggested_severity], ['priority', review.suggested_priority]] as const).map(([key, suggestion]) =>
          <p key={key}><strong>{t(key)} · {suggestion.value ?? '—'}</strong> {suggestion.explanation}</p>)}
      </div>
    </section>
  </>
}

function Compare({ versions, t }: { versions: Version[]; t: T }) {
  const original = versions.at(-1)!
  const latest = versions[0]
  const [sourceId, setSourceId] = useState(original.id)
  const [targetId, setTargetId] = useState(latest.id)
  const first = versions.find(version => version.id === sourceId)!
  const last = versions.find(version => version.id === targetId)!
  const firstScore = original.reviews.at(-1)!.score
  const lastScore = latest.reviews[0].score
  const changes = fields.filter(key => formatted(first.content[key]) !== formatted(last.content[key]))
  const oldFiles = first.attachments.map(file => file.original_filename).join('\n')
  const newFiles = last.attachments.map(file => file.original_filename).join('\n')
  return <div className="compare-content">
    <div className="comparison-scores">
      <div><small>{t('first')}</small><strong>{firstScore}</strong></div><div><small>{t('last')}</small><strong>{lastScore}</strong></div>
      <div><small>{t('scoreDifference')}</small><strong>{deltaLabel(lastScore - firstScore)}</strong></div>
    </div>
    {versions.length > 1 && <div className="compare-select two-col">
      <label>{t('sourceVersion')}<select value={sourceId} onChange={event => setSourceId(Number(event.target.value))}>
        {versions.map(version => <option key={version.id} value={version.id}>{t('version')} {version.version_number}</option>)}
      </select></label>
      <label>{t('targetVersion')}<select value={targetId} onChange={event => setTargetId(Number(event.target.value))}>
        {versions.map(version => <option key={version.id} value={version.id}>{t('version')} {version.version_number}</option>)}
      </select></label>
    </div>}
    {changes.map(key => <div className="field-diff" key={key}><h3>{t(key)}</h3><div className="two-col">
      <div><small>{t('original')}</small><p>{formatted(first.content[key]) || '—'}</p></div>
      <div><small>{t('current')}</small><p>{formatted(last.content[key]) || '—'}</p></div></div></div>)}
    {oldFiles !== newFiles && <div className="field-diff"><h3>{t('attachments')}</h3><div className="two-col">
      <div><small>{t('original')}</small><p>{oldFiles || '—'}</p></div><div><small>{t('current')}</small><p>{newFiles || '—'}</p></div>
    </div></div>}
    {!changes.length && oldFiles === newFiles && <p className="muted">{t('noChanges')}</p>}
  </div>
}

export function Detail({ report, reviewId, t }: { report: ReportDetail; reviewId?: number; t: T }) {
  const [modal, setModal] = useState<'export' | 'review' | 'existing' | 'example' | 'exampleResult' | 'compare' | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [existing, setExisting] = useState<number | undefined>()
  const [example, setExample] = useState<Content | null>(null)
  const last = report.versions[0]
  const first = report.versions.at(-1)
  const selected = reviewId ? report.versions.find(version => version.reviews.some(review => review.id === reviewId)) : last
  const review = reviewId ? selected?.reviews.find(review => review.id === reviewId) : selected?.reviews[0]
  const base = `#report/${report.id}`

  async function run(action: 'review' | 'example', force = false) {
    setBusy(true); setError(null); setModal(null)
    try {
      if (action === 'review') {
        const response = await api<Review>(`/reports/${report.id}/reviews`, 'POST', { consent: true, force })
        window.location.hash = base + '/review/' + response.id
      } else if (selected) {
        setExample(await api<Content>(`/reports/${report.id}/example`, 'POST', { consent: true, version_id: selected.id }))
        setModal('exampleResult')
      }
    } catch (failure) {
      if (failure instanceof ApiError && failure.code === 'review_exists') {
        setExisting(failure.details?.review_id); setModal('existing')
      } else setError(failure)
    } finally { setBusy(false) }
  }

  return <>
    <a className="text-action back-link" href={reviewId ? base : '#reports'}><ArrowLeft size={16}/>{t(reviewId ? 'report' : 'allReports')}</a>
    <Heading title={report.content.summary || t('untitled')} subtitle={report.display_id + (report.project ? ' · ' + report.project : '')}
      actions={<Status report={report} t={t}/>}/>
    <div className="button-row detail-actions">
      <a className="button secondary" href={'#edit/' + report.id}><Pencil size={16}/>{t(review ? 'editOwn' : 'edit')}</a>
      {review && <button className="button primary" disabled={busy} onClick={() => setModal('review')}><RefreshCw size={16}/>{t('recheck')}</button>}
      {review && <button className="button secondary" disabled={busy} onClick={() => setModal('example')}><Sparkles size={16}/>{t('example')}</button>}
      <ExportButton t={t} onClick={() => setModal('export')}/>
    </div>
    {!!error && <ErrorNotice error={error} t={t}/>}
    {busy && <Loading t={t}/>}
    {!reviewId && <section className="panel section-gap"><div className="panel-heading"><h2>{t('report')}</h2></div>
      <ContentView content={report.content} files={report.attachments} reportId={report.id} t={t} onError={setError}/></section>}
    {review ? <>
      {reviewId && selected && <details className="panel report-snapshot"><summary>{t('version')} {selected.version_number} · {t('report')}</summary>
        <ContentView content={selected.content} files={selected.attachments} reportId={report.id} t={t} onError={setError}/></details>}
      <div className="section-gap"><ReviewPanel review={review} t={t}/></div>
    </> : reviewId && <ErrorNotice error={new ApiError('version_missing')} t={t}/>}
    <section className="panel section-gap">
      <div className="panel-heading"><h2><History size={18}/>{t('history')}</h2>
        {first && last && <button className="button secondary small" onClick={() => setModal('compare')}><GitCompareArrows size={16}/>{t('compare')}</button>}
      </div>
      {report.versions.length ? report.versions.map(version => <div className="version-entry" key={version.id}>
        <h3>{t('version')} {version.version_number} <small>{dateTimeLabel(version.created_at)}</small></h3>
        {version.reviews.map(item => <a key={item.id} href={base + '/review/' + item.id}
          aria-current={reviewId === item.id ? 'page' : undefined}><span>{dateTimeLabel(item.created_at)}</span><strong>{item.score} / 100</strong><span>{t('openReview')}</span></a>)}
      </div>) : <Empty title={t('noVersions')}/>}
    </section>
    {modal === 'export' && <ExportDialog report={report} reviewId={reviewId} t={t} close={() => setModal(null)}/>}
    {(modal === 'review' || modal === 'example') && <Modal title={t(modal === 'review' ? 'recheck' : 'exampleTitle')} t={t} close={() => setModal(null)}>
      <p>{t('privacy')}</p><div className="button-row modal-actions">
        <button className="button secondary" onClick={() => setModal(null)}>{t('cancel')}</button>
        <button className="button primary" onClick={() => void run(modal)}>{t(modal === 'review' ? 'consent' : 'exampleConsent')}</button>
      </div></Modal>}
    {modal === 'existing' && <Modal title={t('results')} t={t} close={() => setModal(null)}>
      <p>{t('reviewExists')}</p><div className="button-row modal-actions">
        <a className="button secondary" onClick={() => setModal(null)} href={base + '/review/' + existing}>{t('openReview')}</a>
        <button className="button primary" onClick={() => void run('review', true)}>{t('recheck')}</button>
      </div></Modal>}
    {modal === 'exampleResult' && example && <Modal title={t('exampleTitle')} t={t} close={() => setModal(null)}>
      <ContentView content={example} reportId={report.id} t={t} onError={setError}/></Modal>}
    {modal === 'compare' && first && last && <Modal title={t('compare')} t={t} close={() => setModal(null)}>
      <Compare versions={report.versions} t={t}/></Modal>}
  </>
}
