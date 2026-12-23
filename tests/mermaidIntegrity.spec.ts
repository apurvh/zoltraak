import { expect, test } from '@playwright/test'

test('Mermaid cannot submit a previous SVG with newly edited source', async ({ page }) => {
	await page.goto('/')
	await page.waitForFunction(() => window.__zoltraakTestApi?.getCurrentToolId())
	await page.keyboard.press('Meta+k')
	await page.getByRole('option', { name: 'Insert Mermaid diagram' }).click()
	const insert = page.getByRole('button', { name: /^Insert/ })
	await expect(insert).toBeEnabled()
	// The current render is valid. Change the actual source and try to submit
	// inside the debounce window (both keyboard and button must be guarded).
	const editor = page.locator('.cm-content')
	await editor.focus()
	await page.keyboard.press('Escape')
	await page.keyboard.press('i')
	await page.keyboard.insertText('not a valid diagram\n')
	await expect(editor).toContainText('not a valid diagram')
	await page.keyboard.press('Control+Enter')
	await expect(page.getByRole('dialog', { name: 'Mermaid editor' })).toBeVisible()
	expect(await page.evaluate(() => window.__zoltraakTestApi?.getMermaidElements())).toEqual([])
})
