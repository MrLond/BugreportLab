import { test, expect } from '@playwright/test'

test('test user creates, reviews, revises, compares, exports, and cannot read another user', async ({ page, request }) => {
  await page.route('https://telegram.org/js/**', route => route.abort())
  await page.goto('/')
  await expect(page.getByText('Тестовая среда')).toBeVisible()
  await expect(page.getByText('У тебя пока нет баг-репортов')).toBeVisible()
  await page.getByRole('link', { name: 'Создать баг-репорт' }).first().click()
  await page.getByLabel('Заголовок', { exact: true }).fill('Список не обновляется после сохранения')
  await page.getByLabel('Проект', { exact: true }).fill('Lab')
  await page.getByRole('button', { name: 'Добавить шаг' }).click()
  await page.getByLabel('Шаг 1', { exact: true }).fill('Сохранить новую запись.')
  await page.getByRole('button', { name: 'Сохранить черновик' }).click()
  await expect(page).toHaveURL(/#edit\/\d+/)
  const id = Number(page.url().split('/').at(-1))

  async function review() {
    await page.getByRole('button', { name: 'Отправить на проверку' }).click()
    await page.getByRole('button', { name: 'Подтвердить отправку' }).click()
    await expect(page.getByRole('heading', { name: 'Отлично' })).toBeVisible()
  }

  await review()
  await page.getByRole('link', { name: 'Исправить самостоятельно' }).click()
  await page.getByLabel('Фактический результат', { exact: true }).fill('Новая запись видна только после обновления страницы.')
  await expect(page.getByText('Черновик сохранён')).toBeVisible()
  await review()
  await expect(page.getByRole('heading', { name: /Версия 2/ })).toBeVisible()
  await page.getByRole('button', { name: 'Сравнить версии' }).click()
  await expect(page.getByRole('dialog').getByText('Новая запись видна только после обновления страницы.')).toBeVisible()
  await page.getByRole('button', { name: 'Закрыть' }).click()

  await page.getByRole('button', { name: 'Экспортировать' }).click()
  await page.getByRole('button', { name: 'JSON' }).click()
  await page.getByLabel('Включить оценку и комментарии ИИ').check()
  const pending = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Скачать' }).click()
  const download = await pending
  expect(download.suggestedFilename()).toBe('BUG-001.json')
  const stream = await download.createReadStream()
  const chunks = []
  for await (const chunk of stream) chunks.push(chunk)
  const exported = JSON.parse(Buffer.concat(chunks).toString())
  expect(exported.review.score).toBe(100)

  expect((await request.get(`/api/reports/${id}`, { headers: { 'X-Test-User': 'secondary' } })).status()).toBe(404)
  const other = await request.post('/api/reports', { headers: { 'X-Test-User': 'secondary' }, data: { summary: 'Другой пользователь' } })
  expect(other.ok()).toBeTruthy()
  expect((await request.get(`/api/reports/${(await other.json()).id}`)).status()).toBe(404)
})

test('mobile uses bottom navigation and retains saved settings', async ({ page }) => {
  await page.route('https://telegram.org/js/**', route => route.abort())
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  const nav = page.getByRole('navigation')
  const bounds = await nav.boundingBox()
  expect(bounds?.y).toBeGreaterThan(760)
  await nav.getByRole('link', { name: 'Настройки' }).click()
  await page.getByRole('button', { name: 'Светлая' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  await page.getByRole('button', { name: 'English' }).click()
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
})
