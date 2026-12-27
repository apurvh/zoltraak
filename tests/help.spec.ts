import { expect, test } from '@playwright/test'

test('Help shines on reload and lists only the essential shortcuts', async ({ page }) => {
	await page.goto('/')
	const help = page.getByRole('button', { name: 'Help', exact: true })
	await expect(help).toBeVisible()
	await page.reload()
	await expect(help).toHaveCSS('animation-name', 'help-glow')
	await help.click()
	const dialog = page.getByRole('dialog')
	await expect(dialog.locator('a:visible')).toHaveCount(0)
	await expect(dialog.locator('kbd:visible')).toHaveText(['R', 'A', 'Double-click', 'Z', 'Cmd', 'D', 'D', 'Q', 'S'])
	await expect(dialog.locator('.HelpDialog__shortcut:visible > span:first-child')).toHaveText([
		'Rectangle', 'Arrow', 'Text', 'Toggle fit and actual size',
		'Duplicate', 'Database', 'Queue', 'Stick User',
	])
	await page.keyboard.press('Escape')
	await expect(dialog).toHaveCount(0)
	await page.keyboard.press('?')
	await expect(dialog.locator('.HelpDialog__shortcut:visible')).toHaveCount(8)
	await page.mouse.click(10, 10)
	await expect(dialog).toHaveCount(0)
})

test('Help respects reduced motion', async ({ page }) => {
	await page.emulateMedia({ reducedMotion: 'reduce' })
	await page.goto('/')
	await expect(page.getByRole('button', { name: 'Help', exact: true })).toHaveCSS('animation-name', 'none')
})
