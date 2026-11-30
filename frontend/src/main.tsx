import { Bug, ChartNoAxesCombined, ChevronRight, FileText, House, Moon, Settings2, Sun } from 'lucide-react'
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { api, telegram, type Profile, type ReportDetail } from './api'
import { Detail } from './detail'
import { Editor } from './editor'
import { translator, type T } from './i18n'
import { Dashboard, ProgressPage } from './overview'
import { ReportsPage } from './reports'
import { useResource } from './resource'
import { Brand, ErrorNotice, Heading, Loading } from './ui'
import './styles.css'

const nav = [
  ['home', House], ['reports', FileText], ['progress', ChartNoAxesCombined], ['settings', Settings2],
] as const

function Navigation({ current, t, profile }: { current: string; t: T; profile: Profile }) {
  return <aside className="sidebar">
    <div className="sidebar-brand"><Brand/></div>
    <nav aria-label={t('workspace')}>
      <p className="nav-caption">{t('workspace')}</p>
      {nav.map(([key, Icon]) => <a key={key} className={current === key ? 'active' : undefined} href={'#' + key}
        aria-current={current === key ? 'page' : undefined}><Icon size={19}/><span>{t(key)}</span></a>)}
    </nav>
    <a href="#settings" className="account"><span className="avatar">{Array.from(profile.name)[0]?.toUpperCase() || <Bug size={17}/>}</span>
      <span><strong>{profile.name}</strong><small>{t('personal')}</small></span><ChevronRight size={16} className="account-chevron"/></a>
  </aside>
}

function SettingsPage({ profile, t, onChange }: { profile: Profile; t: T; onChange: (profile: Profile) => void }) {
  const [error, setError] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)

  async function update(values: Partial<Pick<Profile, 'theme' | 'language'>>) {
    setError(null); setBusy(true)
    try {
      const payload = await api<Pick<Profile, 'theme' | 'language'>>('/me', 'PUT',
        { theme: profile.theme, language: profile.language, ...values })
      onChange({ ...profile, ...payload })
    } catch (failure) { setError(failure) }
    finally { setBusy(false) }
  }

  return <>
    <Heading title={t('settings')} subtitle={t('settingsIntro')}/>
    <section className="panel settings-panel">
      <div><h2>{t('theme')}</h2><div className="segments">
        <button disabled={busy} aria-pressed={profile.theme === 'dark'} onClick={() => void update({ theme: 'dark' })}><Moon size={17}/>{t('dark')}</button>
        <button disabled={busy} aria-pressed={profile.theme === 'light'} onClick={() => void update({ theme: 'light' })}><Sun size={17}/>{t('light')}</button>
      </div></div>
      <div><h2>{t('language')}</h2><div className="segments">
        <button disabled={busy} aria-pressed={profile.language === 'ru'} onClick={() => void update({ language: 'ru' })}>Русский</button>
        <button disabled={busy} aria-pressed={profile.language === 'en'} onClick={() => void update({ language: 'en' })}>English</button>
      </div></div>
    </section>
    {!!error && <ErrorNotice error={error} t={t}/>}
  </>
}

function ReportRoute({ id, edit, reviewId, profile, t }: { id: number; edit: boolean; reviewId?: number; profile: Profile; t: T }) {
  const { data, error, reload } = useResource(() => api<ReportDetail>('/reports/' + id), `${id}/${reviewId ?? ''}`)
  if (error) return <ErrorNotice error={error} t={t} retry={reload}/>
  if (!data) return <Loading t={t}/>
  return edit ? <Editor initial={data} owner={profile.id} t={t}/> : <Detail report={data} reviewId={reviewId} t={t}/>
}

export function App() {
  const [route, setRoute] = useState(() => window.location.hash.slice(1) || 'home')
  const { data, error, reload } = useResource(() => api<Profile>('/me'), 'profile')
  const [preferences, setPreferences] = useState<Profile | null>(null)
  const profile = preferences ?? data
  const t = translator(profile?.language ?? 'ru')
  const [page, id, section, reviewId] = route.split('/')
  const current = page === 'report' || page === 'edit' || page === 'new' ? 'reports' :
    nav.some(([key]) => key === page) ? page : 'home'

  useEffect(() => {
    const update = () => { setRoute(window.location.hash.slice(1) || 'home'); window.scrollTo(0, 0) }
    window.addEventListener('hashchange', update)
    telegram()?.ready()
    if (telegram()?.initData) telegram()?.expand()
    return () => window.removeEventListener('hashchange', update)
  }, [])
  useEffect(() => {
    document.documentElement.lang = profile?.language ?? 'ru'
    document.documentElement.dataset.theme = profile?.theme ?? 'dark'
    const background = profile?.theme === 'light' ? '#f5f7f8' : '#101113'
    document.querySelector('meta[name=theme-color]')?.setAttribute('content', background)
    try {
      if (telegram()?.initData && telegram()?.isVersionAtLeast('6.9')) {
        telegram()?.setHeaderColor?.(background)
        telegram()?.setBackgroundColor?.(background)
      }
    } catch { /* The web view can manage its own chrome. */ }
  }, [profile?.language, profile?.theme])

  if (!profile) return <div className="bootstrap"><Brand/>{error ? <ErrorNotice error={error} t={t} retry={reload}/> : <Loading t={t}/>}</div>

  let view
  if (page === 'new') view = <Editor owner={profile.id} t={t}/>
  else if ((page === 'edit' || page === 'report') && /^\d+$/.test(id ?? '')) view = <ReportRoute id={Number(id)}
    edit={page === 'edit'} reviewId={section === 'review' ? Number(reviewId) : undefined} profile={profile} t={t}/>
  else if (page === 'reports') view = <ReportsPage t={t}/>
  else if (page === 'progress') view = <ProgressPage t={t}/>
  else if (page === 'settings') view = <SettingsPage profile={profile} t={t} onChange={setPreferences}/>
  else view = <Dashboard t={t} name={profile.name}/>

  return <div className="app-shell">
    <Navigation current={current} t={t} profile={profile}/>
    <div className="main-shell"><header className="topbar">
      <div className="topbar-brand"><Brand/></div>
      <div className="crumb"><span>BugReport Lab</span><ChevronRight size={14}/><strong>{t(current as typeof nav[number][0])}</strong></div>
      {profile.test_mode ? <span className="test-indicator">{t('testMode')}</span> :
        <a className="icon-button top-settings" aria-label={t('settings')} href="#settings"><Settings2 size={18}/></a>}
    </header>
    <main key={route} className="main-content">{view}</main></div>
  </div>
}

const root = document.getElementById('root')
if (root) createRoot(root).render(<App/>)
