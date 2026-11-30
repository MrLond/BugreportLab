import { useEffect, useState } from 'react'

export function useResource<T>(load: () => Promise<T>, key: string) {
  const [state, setState] = useState<{ key: string; data: T | null; error: unknown }>({ key, data: null, error: null })
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    let active = true
    setState({ key, data: null, error: null })
    load().then(
      data => { if (active) setState({ key, data, error: null }) },
      error => { if (active) setState({ key, data: null, error }) },
    )
    return () => { active = false }
    // The caller's key represents the resource identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, revision])
  return { ...(state.key === key ? state : { data: null, error: null }), reload: () => setRevision(value => value + 1) }
}
