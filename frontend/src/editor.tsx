import { ArrowDown, ArrowLeft, ArrowUp, CircleHelp, FileImage, LoaderCircle, Paperclip, Plus, Save, Sparkles, Trash2 } from 'lucide-react'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { ApiError, api, blank, limits, priorities, priorityLabels, reproducibilities, request, severities, type Attachment, type Content, type Report, type ReportDetail, type Review } from './api'
import type { Key, T } from './i18n'
import { ErrorNotice, Heading, Modal } from './ui'

type TextField = 'summary' | 'project' | 'environment' | 'preconditions' | 'actual' | 'expected' | 'additional'
type SelectField = 'severity' | 'priority' | 'reproducibility'
interface Recovery { content: Content; revision: number; key: string; reportId?: number }
const equal = (a: Content, b: Content) => JSON.stringify(a) === JSON.stringify(b)
const lengthOf = (value: string) => Array.from(value).length
const tooLong = (content: Content) => (Object.keys(limits) as (keyof typeof limits)[]).some(key => {
  if (key === 'step') return content.steps.some(step => lengthOf(step) > limits.step)
  if (key === 'steps') return content.steps.length > limits.steps
  return lengthOf(content[key]) > limits[key]
})

function readRecovery(key: string): Recovery | null {
  try {
    const stored = localStorage.getItem(key)
    return stored ? JSON.parse(stored) : null
  } catch { return null }
}

function Field({ name, t, children, invalid, id }: { name: keyof Content | 'attachments'; t: T; children: ReactNode; invalid?: boolean; id?: string }) {
  const [help, setHelp] = useState(false)
  const helpId = useId()
  return <div className="field">
    <div className="field-label"><label htmlFor={id}>{t(name)}</label>
      <button type="button" className="hint-button" aria-label={t('info') + ': ' + t(name)}
        aria-controls={helpId} aria-expanded={help} onClick={() => setHelp(!help)}><CircleHelp size={15}/></button></div>
    {help && <small id={helpId} className="field-help">{t(('help_' + name) as Key)}</small>}
    {children}{invalid && <small className="field-error" role="alert">{t('tooLong')}</small>}
  </div>
}

export async function openAttachment(reportId: number, attachmentId: number) {
  const tab = window.open('', '_blank')
  if (tab) tab.opener = null
  try {
    const response = await request(`/reports/${reportId}/attachments/${attachmentId}`)
    const url = URL.createObjectURL(await response.blob())
    if (tab) tab.location.href = url
    else { const link = document.createElement('a'); link.href = url; link.download = 'image'; link.click() }
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
  } catch (error) { tab?.close(); throw error }
}

export function Editor({ initial, owner, t }: { initial?: ReportDetail; owner: number; t: T }) {
  const cacheKey = `bugreport.sketch.${owner}.${initial?.id ?? 'new'}`
  const [cached] = useState(() => readRecovery(cacheKey))
  const [content, setContent] = useState(cached?.content ?? initial?.content ?? blank)
  const [attachments, setAttachments] = useState(initial?.attachments ?? [])
  const [saveState, setSaveState] = useState(cached ? 'unsaved' : initial ? 'saved' : null)
  const [error, setError] = useState<unknown>(null)
  const [recoveryError, setRecoveryError] = useState(false)
  const [busy, setBusy] = useState<'upload' | 'review' | 'save' | null>(null)
  const [consent, setConsent] = useState(false)
  const [existing, setExisting] = useState<number | null>(null)
  const [leaving, setLeaving] = useState(false)
  const mutable = useRef(content)
  const saved = useRef(initial?.content ?? blank())
  const report = useRef<Pick<Report, 'id' | 'revision'> | null>(
    initial ?? (cached?.reportId ? { id: cached.reportId, revision: cached.revision } : null),
  )
  const revision = useRef(cached?.revision || initial?.revision || 0)
  const dirty = useRef(!!cached && !equal(content, saved.current))
  const saving = useRef<Promise<Report> | null>(null)
  const createKey = useRef(cached?.key ?? (typeof crypto.randomUUID === 'function' ? crypto.randomUUID() :
    '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, c =>
      (Number(c) ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> Number(c) / 4).toString(16))))
  const active = useRef(true)
  const input = useRef<HTMLInputElement>(null)

  function persist() {
    try {
      const stored = readRecovery(cacheKey)
      if (dirty.current && (active.current || !stored || stored.key === createKey.current)) {
        localStorage.setItem(cacheKey, JSON.stringify({
          content: mutable.current, revision: revision.current, key: createKey.current, reportId: report.current?.id,
        }))
      } else if (!dirty.current && stored?.key === createKey.current && equal(stored.content, mutable.current)) {
        localStorage.removeItem(cacheKey)
      }
      if (active.current) setRecoveryError(false)
    } catch { if (active.current) setRecoveryError(true) }
  }

  function change<K extends keyof Content>(key: K, value: Content[K]) {
    const next = { ...mutable.current, [key]: value }
    mutable.current = next
    dirty.current = !equal(next, saved.current) || !!saving.current
    setContent(next)
    setSaveState(dirty.current ? 'unsaved' : report.current ? 'saved' : null)
    persist()
  }

  async function flush(explicit = false): Promise<Pick<Report, 'id' | 'revision'> | null> {
    do {
      if (saving.current) {
        await saving.current
        continue
      }
      const snapshot = mutable.current
      if (tooLong(snapshot)) throw new ApiError('validation')
      if (!dirty.current && (!explicit || report.current)) return report.current
      if (active.current) setSaveState('saving')
      if (!dirty.current) { dirty.current = true; persist() }

      const task: Promise<Report> = report.current
        ? api<Report>(`/reports/${report.current.id}`, 'PUT', { content: snapshot, revision: revision.current })
        : request('/reports', {
          method: 'POST', body: JSON.stringify(snapshot), headers: { 'Idempotency-Key': createKey.current },
        }).then(result => result.json())
      saving.current = task
      try {
        const response = await task
        report.current = response
        revision.current = response.revision
        saved.current = response.content
        dirty.current = !equal(mutable.current, saved.current)
        persist()
        if (active.current) setSaveState(dirty.current ? 'unsaved' : 'saved')
      } catch (failure) {
        if (active.current) setSaveState('unsaved')
        throw failure
      } finally { saving.current = null }
    } while (dirty.current && active.current)
    return report.current
  }

  useEffect(() => {
    active.current = true
    const warn = (event: BeforeUnloadEvent) => {
      if (dirty.current || saving.current) { event.preventDefault(); event.returnValue = '' }
    }
    window.addEventListener('beforeunload', warn)
    return () => { active.current = false; window.removeEventListener('beforeunload', warn) }
  }, [])
  useEffect(() => {
    if (!dirty.current || busy || tooLong(content)) return
    const timeout = window.setTimeout(() => {
      flush().then(() => { if (active.current) setError(null) })
        .catch(failure => { if (active.current) setError(failure) })
    }, 750)
    return () => window.clearTimeout(timeout)
  }, [content, busy])

  const textField = (key: TextField, multiline = false) => {
    const invalid = lengthOf(content[key]) > limits[key]
    const props = { id: 'field-' + key, value: content[key], 'aria-invalid': invalid,
      onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => change(key, event.target.value) }
    return <Field name={key} id={props.id} t={t} invalid={invalid}>
      {multiline ? <textarea {...props} rows={3}/> : <input {...props} type="text"/>}
      <span className="field-length">{lengthOf(content[key])}/{limits[key]}</span>
    </Field>
  }
  const selectField = (key: SelectField, options: string[]) =>
    <Field name={key} id={'field-' + key} t={t}><select id={'field-' + key} value={content[key]} onChange={event => change(key, event.target.value)}>
      {options.map(value => <option key={value} value={value}>{priorityLabels[value] || value}</option>)}</select></Field>

  function moveStep(index: number, offset: number) {
    const next = [...content.steps]
    const other = index + offset
    ;[next[index], next[other]] = [next[other], next[index]]
    change('steps', next)
  }

  async function save() {
    setBusy('save'); setError(null)
    try {
      const item = await flush(true)
      if (!initial && item) window.location.hash = 'edit/' + item.id
    } catch (failure) { setError(failure) }
    finally { setBusy(null) }
  }

  async function review(force: boolean) {
    setConsent(false); setExisting(null); setBusy('review'); setError(null)
    try {
      const item = await flush(true)
      if (!item) return
      const result = await api<Review>(`/reports/${item.id}/reviews`, 'POST', { consent: true, force })
      window.location.hash = `report/${item.id}/review/${result.id}`
    } catch (failure) {
      if (failure instanceof ApiError && failure.code === 'review_exists' && failure.details?.review_id) {
        setExisting(failure.details.review_id)
      } else setError(failure)
    } finally { setBusy(null) }
  }

  async function upload(files: File[]) {
    setError(null)
    if (attachments.length + files.length > 5) return setError(new ApiError('attachment_count'))
    if (files.some(file => file.size > 5 * 1024 * 1024)) return setError(new ApiError('attachment_size'))
    if (files.some(file => !['image/png', 'image/jpeg', 'image/webp'].includes(file.type))) return setError(new ApiError('attachment_type'))
    setBusy('upload')
    try {
      const item = await flush(true)
      if (!item) return
      for (const file of files) {
        const form = new FormData()
        form.append('file', file)
        const attachment = await api<Attachment>(`/reports/${item.id}/attachments`, 'POST', form)
        setAttachments(current => [...current, attachment])
      }
    } catch (failure) { setError(failure) }
    finally { setBusy(null) }
  }

  async function removeAttachment(attachmentId: number) {
    if (!report.current) return
    setBusy('upload'); setError(null)
    try {
      await api(`/reports/${report.current.id}/attachments/${attachmentId}`, 'DELETE')
      setAttachments(current => current.filter(item => item.id !== attachmentId))
    } catch (failure) { setError(failure) }
    finally { setBusy(null) }
  }

  const returnRoute = () => { window.location.hash = report.current ? 'report/' + report.current.id : 'reports' }

  return <>
    <button className="text-action back-link" onClick={() => dirty.current ? setLeaving(true) : returnRoute()} disabled={!!busy}><ArrowLeft size={16}/>{t('back')}</button>
    <Heading title={initial ? initial.display_id + ' · ' + t('edit') : t('newReport')} subtitle={t('editorIntro')}/>
    <form onSubmit={event => { event.preventDefault(); void save() }}>
      <fieldset disabled={busy === 'review'} className="editor-fieldset">
        <section className="panel form-panel"><div className="panel-heading"><h2>{t('details')}</h2></div>
          <div className="panel-body form-grid">
            {textField('summary')}{textField('project')}{textField('environment', true)}{textField('preconditions', true)}
            <div className="full-width"><Field name="steps" t={t} invalid={content.steps.length > limits.steps}>
              {content.steps.map((step, index) => <div className="step" key={index}>
                <span className="step-number">{index + 1}</span>
                <div><textarea rows={2} aria-label={t('step') + ' ' + (index + 1)} aria-invalid={lengthOf(step) > limits.step}
                  value={step} onChange={event => change('steps', content.steps.map((value, i) => i === index ? event.target.value : value))}/>
                {lengthOf(step) > limits.step && <small role="alert" className="field-error">{t('tooLong')} ({limits.step})</small>}</div>
                <div className="icon-actions">
                  <button type="button" className="icon-button" aria-label={t('up')} disabled={index === 0} onClick={() => moveStep(index, -1)}><ArrowUp size={16}/></button>
                  <button type="button" className="icon-button" aria-label={t('down')} disabled={index === content.steps.length - 1} onClick={() => moveStep(index, 1)}><ArrowDown size={16}/></button>
                  <button type="button" className="icon-button" aria-label={t('remove')} onClick={() => change('steps', content.steps.filter((_, i) => i !== index))}><Trash2 size={16}/></button>
                </div>
              </div>)}
              <button type="button" className="button secondary small field-action" disabled={content.steps.length >= limits.steps} onClick={() => change('steps', [...content.steps, ''])}><Plus size={16}/>{t('addStep')}</button>
            </Field></div>
            {textField('actual', true)}{textField('expected', true)}
          </div>
        </section>
        <section className="panel form-panel"><div className="panel-heading"><h2>{t('classification')}</h2></div>
          <div className="panel-body form-grid three">
            {selectField('severity', severities)}{selectField('priority', priorities)}{selectField('reproducibility', reproducibilities)}
            <div className="full-width">{textField('additional', true)}</div>
            <div className="full-width"><Field name="attachments" t={t}>
              <div className="upload-area"><Paperclip size={21}/><span>{t('uploadHint')}</span>
                <button type="button" className="button secondary small" disabled={!!busy || attachments.length >= 5}
                  onClick={() => input.current?.click()}>{t('upload')}</button>
                <input hidden ref={input} type="file" accept="image/png,image/jpeg,image/webp" multiple
                  onChange={event => { const files = Array.from(event.currentTarget.files ?? []); event.currentTarget.value = ''; if (files.length) void upload(files) }}/>
              </div>
              {attachments.map(file => <div className="attachment" key={file.id}><FileImage size={17}/>
                <button className="text-action" type="button" onClick={() => {
                  if (report.current) void openAttachment(report.current.id, file.id).catch(setError)
                }}>{file.original_filename}</button><small>{Math.ceil(file.file_size / 1024)} KB</small>
                <button className="icon-button" type="button" disabled={!!busy} aria-label={t('remove')} onClick={() => void removeAttachment(file.id)}><Trash2 size={16}/></button>
              </div>)}
            </Field></div>
          </div>
        </section>
      </fieldset>
      {!!error && <ErrorNotice t={t} error={error}/>}
      {recoveryError && <ErrorNotice t={t} error={new ApiError('recovery_error')}/>}
      <div className="editor-footer">
        <span role="status">{(busy || saveState === 'saving') && <LoaderCircle size={15} className="spin"/>}
          {busy === 'review' ? t('checking') : busy === 'upload' ? t('loading') : saveState ? t(saveState as Key) : ''}</span>
        <div className="button-row">
          <button type="button" className="button secondary" disabled={!!busy} onClick={() => dirty.current ? setLeaving(true) : returnRoute()}>{t('cancel')}</button>
          <button type="submit" className="button secondary" disabled={!!busy || tooLong(content)}><Save size={16}/>{t('save')}</button>
          <button type="button" className="button primary" disabled={!!busy || tooLong(content)} onClick={() => setConsent(true)}><Sparkles size={16}/>{t('submit')}</button>
        </div>
      </div>
    </form>
    {consent && <Modal title={t('submit')} t={t} close={() => setConsent(false)}><p>{t('privacy')}</p>
      <div className="button-row modal-actions"><button className="button secondary" onClick={() => setConsent(false)}>{t('cancel')}</button>
        <button className="button primary" onClick={() => void review(false)}>{t('consent')}</button></div></Modal>}
    {existing !== null && <Modal title={t('results')} t={t} close={() => setExisting(null)}><p>{t('reviewExists')}</p>
      <div className="button-row modal-actions"><a className="button secondary" href={`#report/${report.current?.id}/review/${existing}`}>{t('openReview')}</a>
        <button className="button primary" onClick={() => void review(true)}>{t('recheck')}</button></div></Modal>}
    {leaving && <Modal title={t('unsaved')} t={t} close={() => setLeaving(false)}><p>{t('leaveMessage')}</p>
      <div className="button-row modal-actions"><button className="button secondary" onClick={() => { setLeaving(false); returnRoute() }}>{t('leave')}</button>
        <button className="button primary" onClick={() => { setLeaving(false); void save() }}>{t('save')}</button></div></Modal>}
  </>
}
