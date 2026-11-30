import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach, vi } from 'vitest'

Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { value: function (this: HTMLDialogElement) { this.open = true } })
Object.defineProperty(HTMLDialogElement.prototype, 'close', { value: function (this: HTMLDialogElement) { this.open = false } })
document.documentElement.lang = 'ru'

afterEach(() => {
  cleanup()
  localStorage.clear()
  location.hash = ''
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
