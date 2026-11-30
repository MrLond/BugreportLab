import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, test, vi } from 'vitest'
import { blank, type Report, type ReportDetail, type Review } from './api'
import { ReviewPanel } from './detail'
import { Editor } from './editor'
import { translator } from './i18n'
import { Dashboard } from './overview'
import { ReportsPage } from './reports'

const t = translator('ru')
const sample = (id: number, summary: string, extra?: Partial<Report>): Report => ({
  id, display_id: 'BUG-00' + id, project: 'Web', status: 'Draft', content: { ...blank(), summary, project: 'Web' },
  score: null, revision: 1, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z', ...extra,
})
const detail = (report: Report): ReportDetail => ({ ...report, versions: [], attachments: [] })
const json = (body: unknown, status = 200): Partial<Response> => ({
  status, ok: status >= 200 && status < 300, json: async () => body,
})

describe('report editor', () => {
  test('creates an incomplete draft on explicit save', async () => {
    const report = sample(1, 'Пустой черновик')
    const fetch = vi.fn().mockImplementation(async (_path, options) => json({ ...report, content: JSON.parse(options.body) }, 201))
    vi.stubGlobal('fetch', fetch)
    render(<Editor owner={1} t={t}/>)
    fireEvent.change(screen.getByLabelText('Заголовок', { exact: true }), { target: { value: report.content.summary } })
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить черновик' }))
    await waitFor(() => expect(location.hash).toBe('#edit/1'))
    expect(fetch.mock.calls[0][0]).toBe('/api/reports')
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({ summary: report.content.summary, steps: [], actual: '' })
  })

  test('autosaves reordered steps and edits with the current revision', async () => {
    const report = sample(1, 'Старый заголовок')
    report.content.steps = ['A', 'B']
    const fetch = vi.fn().mockImplementation(async (_path, options) => {
      const payload = JSON.parse(options.body)
      return json({ ...report, revision: 2, content: payload.content })
    })
    vi.stubGlobal('fetch', fetch)
    render(<Editor owner={1} t={t} initial={detail(report)}/>)
    fireEvent.change(screen.getByLabelText('Заголовок', { exact: true }), { target: { value: 'Новый заголовок' } })
    fireEvent.click(screen.getAllByRole('button', { name: 'Переместить вниз' })[0])
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1), { timeout: 2000 })
    expect(fetch.mock.calls[0][0]).toBe('/api/reports/1')
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({
      revision: 1, content: { summary: 'Новый заголовок', steps: ['B', 'A'] },
    })
    await waitFor(() => expect(localStorage.getItem('bugreport.sketch.1.1')).toBeNull())
  })

  test('keeps unsaved text locally after a network failure and restores it', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
    const report = detail(sample(1, 'Original'))
    const first = render(<Editor owner={1} t={t} initial={report}/>)
    fireEvent.change(screen.getByLabelText('Заголовок', { exact: true }), { target: { value: 'Local edit' } })
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить черновик' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Нет связи с сервером')
    first.unmount()
    render(<Editor owner={1} t={t} initial={report}/>)
    expect(screen.getByLabelText('Заголовок', { exact: true })).toHaveValue('Local edit')
  })
})

test('renders rubric and actionable feedback', () => {
  const review: Review = {
    id: 1, score: 85, summary: 'Шаги достаточно ясны.', criteria: [{
      key: 'steps', score: 22, max_score: 25, explanation: 'Путь к форме ясен.', issues: ['Нет способа входа.'],
      recommendations: ['Опиши состояние сессии.'],
    }], strengths: ['Указан проект.'], issues: [], recommendations: [], uncertainty: [],
    suggested_severity: { value: null, explanation: 'Нужно понять влияние.' },
    suggested_priority: { value: 'P2', explanation: 'Есть обходной путь.' },
    created_at: '2026-01-01T00:00:00Z', model_name: 'test-adapter', rubric_version: '1.0',
  }
  render(<ReviewPanel review={review} t={t}/>)
  expect(screen.getByRole('heading', { name: 'Хороший баг-репорт' })).toBeVisible()
  expect(screen.getByText('85')).toBeVisible()
  expect(screen.getByText('Указан проект.')).toBeVisible()
  screen.getByText('Качество шагов воспроизведения').closest('details')!.open = true
  expect(screen.getByText('Опиши состояние сессии.')).toBeVisible()
})

test('renders real empty statistics without sample reports', async () => {
  vi.stubGlobal('fetch', vi.fn(async path => String(path).endsWith('/progress')
    ? json({ created: 0, reviewed: 0, average: null, best: null, change: null }) : json([])))
  render(<Dashboard t={t} name="Ира"/>)
  expect(await screen.findByText('У тебя пока нет баг-репортов')).toBeVisible()
  expect(screen.getAllByText('0')).toHaveLength(2)
  expect(screen.getAllByText('—')).toHaveLength(3)
  expect(screen.getByRole('heading', { name: 'Привет, Ира!' })).toBeVisible()
})

test('filters reports by search, status and minimum score', async () => {
  const failed = sample(2, 'Checkout is slow', { status: 'Needs Improvement', score: 48 })
  const passed = sample(3, 'Checkout form freezes', { status: 'Reviewed', score: 82 })
  vi.stubGlobal('fetch', vi.fn(async () => json([sample(1, 'Cannot sign in'), failed, passed])))
  render(<ReportsPage t={t}/>)
  expect(await screen.findByText('Cannot sign in')).toBeVisible()
  fireEvent.change(screen.getByLabelText('Поиск по заголовку'), { target: { value: 'checkout' } })
  expect(screen.queryByText('Cannot sign in')).not.toBeInTheDocument()
  fireEvent.change(screen.getByLabelText('Статус'), { target: { value: 'Reviewed' } })
  expect(screen.queryByText('Checkout is slow')).not.toBeInTheDocument()
  expect(screen.getByText('Checkout form freezes')).toBeVisible()
  fireEvent.change(screen.getByLabelText('Оценка от'), { target: { value: 90 } })
  expect(screen.getByText('По выбранным фильтрам ничего не найдено')).toBeVisible()
})
