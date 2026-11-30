import type { Language } from './i18n'

export const severities = ['Blocker', 'Critical', 'Major', 'Minor', 'Trivial', 'Not specified']
export const priorities = ['P0', 'P1', 'P2', 'P3', 'Not specified']
export const reproducibilities = ['Always', 'Sometimes', 'Once', 'Unknown']
export const statuses = ['Draft', 'Under Review', 'Needs Improvement', 'Reviewed'] as const
export const priorityLabels: Record<string, string> = { P0: 'P0 — Immediate', P1: 'P1 — High', P2: 'P2 — Medium', P3: 'P3 — Low' }
export const limits = {
  summary: 180, project: 120, environment: 4000, preconditions: 4000, actual: 4000,
  expected: 4000, additional: 4000, step: 1000, steps: 30,
}
export interface Content {
  summary: string; project: string; environment: string; preconditions: string; steps: string[];
  actual: string; expected: string; severity: string; priority: string; reproducibility: string; additional: string;
}
export const blank = (): Content => ({
  summary: '', project: '', environment: '', preconditions: '', steps: [], actual: '', expected: '',
  severity: 'Not specified', priority: 'Not specified', reproducibility: 'Unknown', additional: '',
})
export const rubric = { title: 10, environment: 15, steps: 25, actual: 15, expected: 15, classification: 10, clarity: 10 }
export type CriterionKey = keyof typeof rubric
export interface Criterion {
  key: CriterionKey; score: number; max_score: number; explanation: string; issues: string[]; recommendations: string[];
}
export interface Suggestion { value: string | null; explanation: string }
export interface Review {
  id: number; score: number; summary: string; criteria: Criterion[]; strengths: string[]; issues: string[];
  recommendations: string[]; uncertainty: string[]; suggested_severity: Suggestion; suggested_priority: Suggestion;
  model_name: string; rubric_version: string; created_at: string;
}
export interface Attachment { id: number; original_filename: string; mime_type: string; file_size: number }
export interface Version { id: number; version_number: number; content: Content; created_at: string; attachments: Attachment[]; reviews: Review[] }
export interface Report {
  id: number; display_id: string; project: string; content: Content; status: typeof statuses[number];
  score: number | null; revision: number; created_at: string; updated_at: string;
}
export interface ReportDetail extends Report { versions: Version[]; attachments: Attachment[] }
export interface Profile { id: number; name: string; language: Language; theme: 'dark' | 'light'; test_mode: boolean }
export interface Progress {
  created: number; reviewed: number; average: number | null; best: number | null; change: number | null;
  average7: number | null; average30: number | null; improvement: number | null;
  weakest: CriterionKey | null; strongest: CriterionKey | null; criteria: Record<CriterionKey, number | null>;
  points: { at: string; score: number }[];
}

declare global {
  interface Window {
    Telegram?: { WebApp?: {
      initData: string; ready: () => void; expand: () => void;
      isVersionAtLeast: (version: string) => boolean;
      downloadFile?: (params: { url: string; file_name: string }, callback?: (accepted: boolean) => void) => void;
      setHeaderColor?: (color: string) => void; setBackgroundColor?: (color: string) => void;
    } };
  }
}
export const telegram = () => window.Telegram?.WebApp

export class ApiError extends Error {
  constructor(public code: string, public details?: { review_id?: number; fields?: { field: string; type: string }[] }) {
    super(code)
  }
}

export async function request(path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers)
  const initData = telegram()?.initData
  if (initData) headers.set('Authorization', 'Telegram ' + initData)
  if (init.body && !(init.body instanceof FormData)) headers.set('Content-Type', 'application/json')
  let response: Response
  try {
    response = await fetch('/api' + path, { ...init, headers, cache: 'no-store' })
  } catch {
    throw new ApiError('network')
  }
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    const detail = body?.detail
    throw new ApiError(typeof detail === 'string' ? detail : detail?.code ?? 'generic', detail)
  }
  return response
}
export async function api<T>(path: string, method = 'GET', value?: unknown): Promise<T> {
  const body = value instanceof FormData ? value : value === undefined ? undefined : JSON.stringify(value)
  const response = await request(path, { method, body })
  return response.status === 204 ? undefined as T : response.json()
}
