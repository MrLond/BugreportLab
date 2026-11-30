import { Activity, ChartNoAxesCombined, CircleCheck, FileText, Gauge, Sparkles, TrendingUp, Trophy } from 'lucide-react'
import { useState } from 'react'
import { api, type Progress, type Report, rubric } from './api'
import type { T } from './i18n'
import { AllReports, CreateButton, Empty, ErrorNotice, Heading, Loading, Metric, Status, dateLabel, deltaLabel, scoreLabel } from './ui'
import { useResource } from './resource'

export function Dashboard({ t, name }: { t: T; name: string }) {
  const reports = useResource(() => api<Report[]>('/reports'), 'reports')
  const progress = useResource(() => api<Progress>('/progress'), 'progress')
  const stats = progress.data
  return <>
    <Heading title={t('greeting').replace('{name}', name)} subtitle={t('dashboardIntro')} actions={<CreateButton t={t}/>}/>
    <section aria-label={t('overview')} className="metric-grid dashboard-metrics">
      <Metric icon={<FileText size={19}/>} label={t('created')} value={stats?.created ?? '—'}/>
      <Metric icon={<CircleCheck size={19}/>} label={t('reviewed')} value={stats?.reviewed ?? '—'}/>
      <Metric icon={<Gauge size={19}/>} label={t('average')} value={scoreLabel(stats?.average ?? null)} suffix={stats?.average != null ? '/ 100' : undefined}/>
      <Metric icon={<Trophy size={19}/>} label={t('best')} value={scoreLabel(stats?.best ?? null)} suffix={stats?.best != null ? '/ 100' : undefined}/>
      <Metric icon={<TrendingUp size={19}/>} label={t('change')} value={deltaLabel(stats?.change ?? null)}/>
    </section>
    {!!progress.error && <ErrorNotice error={progress.error} t={t} retry={progress.reload}/>}
    <section className="panel recent">
      <div className="panel-heading"><h2>{t('recent')}</h2><AllReports t={t}/></div>
      <div className="recent-grid recent-labels"><span>{t('report')}</span><span>{t('status')}</span><span>{t('score')}</span><span>{t('date')}</span></div>
      {reports.error ? <ErrorNotice error={reports.error} t={t} retry={reports.reload}/> : !reports.data ? <Loading t={t}/> : reports.data.length ?
        reports.data.slice(0, 5).map(report => <a href={'#report/' + report.id} key={report.id} className="recent-grid recent-row">
          <span className="report-title"><small>{report.display_id}</small><strong>{report.content.summary || t('untitled')}</strong></span>
          <Status report={report} t={t}/><span>{scoreLabel(report.score)}</span><time>{dateLabel(report.updated_at)}</time>
        </a>) :
        <Empty title={t('noReports')} text={t('emptyHome')}><CreateButton t={t}/></Empty>}
    </section>
    <aside className="coach"><span className="coach-icon"><Sparkles size={22}/></span>
      <div><h2>{t('reviewTip')}</h2><p>{t('reviewTipBody')}</p></div></aside>
  </>
}

function Trend({ points, t }: { points: Progress['points']; t: T }) {
  if (!points.length) return <Empty title={t('noScores')}/>
  const marks = [100, 75, 50, 25, 0]
  const positions = points.map((point, index) => [points.length === 1 ? 440 : 50 + index * 780 / (points.length - 1), 190 - point.score * 1.65])
  return <figure className="chart">
    <svg viewBox="0 0 860 220" role="img" aria-label={t('trend')} preserveAspectRatio="xMidYMid meet">
      {marks.map(mark => <g key={mark}><text x="4" y={194 - mark * 1.65}>{mark}</text><line x1="44" x2="836" y1={190 - mark * 1.65} y2={190 - mark * 1.65}/></g>)}
      <polyline points={positions.map(([x, y]) => x + ',' + y).join(' ')} />
      {positions.map(([x, y], index) => <circle key={index} cx={x} cy={y} r={points.length > 40 ? 3 : 5}>
        <title>{dateLabel(points[index].at)} · {points[index].score}/100</title></circle>)}
      <text x="50" y="214">{dateLabel(points[0].at)}</text>
      {points.length > 1 && <text x="830" y="214" textAnchor="end">{dateLabel(points[points.length - 1].at)}</text>}
    </svg>
  </figure>
}

export function ProgressPage({ t }: { t: T }) {
  const [period, setPeriod] = useState('all')
  const { data, error, reload } = useResource(() => api<Progress>('/progress?period=' + period), period)
  const periods = [['7', 'days7'], ['30', 'days30'], ['all', 'allTime']] as const
  return <>
    <Heading title={t('progress')} subtitle={t('progressIntro')}/>
    <div className="segments" role="group" aria-label={t('progress')}>
      {periods.map(([value, key]) => <button key={value} aria-pressed={period === value} onClick={() => setPeriod(value)}>{t(key)}</button>)}
    </div>
    {error ? <ErrorNotice t={t} error={error} retry={reload}/> : !data ? <Loading t={t}/> : <>
      <div className="metric-grid progress-metrics">
        <Metric icon={<CircleCheck size={19}/>} label={t('reviewed')} value={data.reviewed}/>
        <Metric icon={<Activity size={19}/>} label={t('average7')} value={scoreLabel(data.average7)}/>
        <Metric icon={<ChartNoAxesCombined size={19}/>} label={t('average30')} value={scoreLabel(data.average30)}/>
        <Metric icon={<TrendingUp size={19}/>} label={t('improvement')} value={deltaLabel(data.improvement)}/>
      </div>
      <section className="panel"><div className="panel-heading"><h2>{t('trend')}</h2></div><Trend points={data.points} t={t}/></section>
      <div className="two-col section-gap">
        <section className="panel"><div className="panel-heading"><h2>{t('breakdown')}</h2></div>
          <div className="panel-body skills">{(Object.keys(rubric) as (keyof typeof rubric)[]).map(key =>
            <div key={key}><span>{t('criterion_' + key as `criterion_${keyof typeof rubric}`)}</span>
              <strong>{scoreLabel(data.criteria[key])} / {rubric[key]}</strong>
              <progress aria-label={t('criterion_' + key as `criterion_${keyof typeof rubric}`)} value={data.criteria[key] ?? 0} max={rubric[key]}/></div>)}</div>
        </section>
        <section className="panel panel-body skill-summary">
          <div><span>{t('strongest')}</span><strong>{data.strongest ? t(`criterion_${data.strongest}`) : '—'}</strong></div>
          <div><span>{t('weakest')}</span><strong>{data.weakest ? t(`criterion_${data.weakest}`) : '—'}</strong></div>
        </section>
      </div>
    </>}
  </>
}
