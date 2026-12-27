import { expect, test, type Page } from '@playwright/test'

async function startRename(page: Page, keyboard = false) {
	await page.keyboard.press('Meta+K')
	await page.getByRole('textbox', { name: 'Search pages' }).fill('rename')
	if (keyboard) await page.keyboard.press('Enter')
	else await page.getByRole('option', { name: 'Rename file', exact: true }).click()
	await expect(page.getByRole('dialog', { name: 'Rename file', exact: true })).toBeVisible()
	await expect(page.getByRole('textbox', { name: 'File name', exact: true })).toBeFocused()
}

test.beforeEach(async ({ page }) => {
	await page.goto('/')
	await page.waitForFunction(() => window.__zoltraakTestApi?.getCurrentToolId())
	await page.evaluate(() => window.__zoltraakTestApi!.resetDocument())
})

test('rename preserves the current page, drawing, image references and selection, and persists', async ({ page }, testInfo) => {
	await page.keyboard.press('Meta+K')
	await page.getByRole('option', { name: 'Create new page', exact: true }).click()
	await page.keyboard.press('Meta+K')
	await page.getByRole('option', { name: 'Database', exact: true }).click()
	await expect.poll(() => page.evaluate(() => window.__zoltraakTestApi!.getShapes().length)).toBeGreaterThan(0)
	await page.evaluate(() => {
		const api = window.__zoltraakTestApi!
		api.updateScene({ appState: { selectedElementIds: { [api.getShapes()[0].id]: true } } })
	})
	const before = await page.evaluate(() => ({
		pages: window.__zoltraakTestApi!.getPages(),
		pageId: window.__zoltraakTestApi!.getCurrentPageId(),
		shapes: window.__zoltraakTestApi!.getShapes(),
		selection: window.__zoltraakTestApi!.getSelectedShapeIds(),
	}))
	await startRename(page, true)
	await page.screenshot({ path: testInfo.outputPath('rename-file.png') })
	const input = page.getByRole('textbox', { name: 'File name', exact: true })
	await expect(input).toHaveValue('Page 2')
	expect(await input.evaluate((element: HTMLInputElement) => [element.selectionStart, element.selectionEnd])).toEqual([0, 6])
	await input.fill('  System overview  ')
	await page.keyboard.press('Enter')
	await expect(page.getByRole('dialog', { name: 'Rename file', exact: true })).toBeHidden()
	expect(await page.evaluate(() => window.__zoltraakTestApi!.getPages())).toMatchObject([
		before.pages[0], { id: before.pageId, name: 'System overview' },
	])
	expect(await page.evaluate(() => window.__zoltraakTestApi!.getCurrentPageId())).toBe(before.pageId)
	expect(await page.evaluate(() => window.__zoltraakTestApi!.getShapes())).toEqual(before.shapes)
	expect(await page.evaluate(() => window.__zoltraakTestApi!.getSelectedShapeIds())).toEqual(before.selection)
	expect(await page.evaluate(() => window.__zoltraakTestApi!.getAppState().name)).toBe('System overview')
	await page.keyboard.press('Meta+K')
	await page.getByRole('textbox', { name: 'Search pages' }).fill('System overview')
	await expect(page.getByRole('option', { name: /System overview Current/ })).toBeVisible()
	await page.keyboard.press('Escape')
	await page.reload()
	await page.waitForFunction(() => window.__zoltraakTestApi?.getCurrentToolId())
	expect(await page.evaluate(() => window.__zoltraakTestApi!.getPages()[1])).toMatchObject({ id: before.pageId, name: 'System overview' })
	expect(await page.evaluate(() => window.__zoltraakTestApi!.getCurrentPageId())).toBe(before.pageId)
	// Excalidraw restores missing binding lists as empty arrays on reload.
	expect(await page.evaluate(() => window.__zoltraakTestApi!.getShapes())).toEqual(
		before.shapes.map((shape) => ({ ...shape, props: { ...shape.props, boundElements: shape.props.boundElements ?? [] } }))
	)
	expect(await page.evaluate(() => window.__zoltraakTestApi!.getAppState().name)).toBe('System overview')
})

for (const cancel of ['Escape', 'Cancel', 'outside'] as const) {
	test(`${cancel} cancels rename without changing the page`, async ({ page }) => {
		const before = await page.evaluate(() => window.__zoltraakTestApi!.getPages())
		await startRename(page)
		await page.getByRole('textbox', { name: 'File name', exact: true }).fill('Unsaved name')
		if (cancel === 'Escape') await page.keyboard.press('Escape')
		else if (cancel === 'Cancel') await page.getByRole('button', { name: 'Cancel', exact: true }).click()
		else await page.mouse.click(20, 20)
		await expect(page.getByRole('dialog', { name: 'Rename file', exact: true })).toBeHidden()
		expect(await page.evaluate(() => window.__zoltraakTestApi!.getPages())).toEqual(before)
		await startRename(page)
		await expect(page.getByRole('textbox', { name: 'File name', exact: true })).toHaveValue('Page 1')
	})
}

test('empty, control-character and conflicting names keep the form open with an error', async ({ page }) => {
	await page.keyboard.press('Meta+K')
	await page.getByRole('option', { name: 'Create new page', exact: true }).click()
	const before = await page.evaluate(() => window.__zoltraakTestApi!.getPages())
	await startRename(page)
	const input = page.getByRole('textbox', { name: 'File name', exact: true })
	for (const [name, error] of [
		['   ', 'Enter a file name.'],
		['bad\u007fname', 'File names cannot contain control characters.'],
		['  pAgE 1  ', 'A page with this name already exists.'],
	]) {
		await input.fill(name)
		await page.getByRole('button', { name: 'Rename', exact: true }).click()
		await expect(page.getByRole('alert')).toHaveText(error)
		await expect(input).toHaveAttribute('aria-invalid', 'true')
		expect(await page.evaluate(() => window.__zoltraakTestApi!.getPages())).toEqual(before)
	}
	// Keeping the current name is valid; changing only its case is valid too.
	await input.fill('Page 2')
	await page.keyboard.press('Enter')
	await expect(page.getByRole('dialog', { name: 'Rename file', exact: true })).toBeHidden()
	await startRename(page)
	await input.fill('PAGE 2')
	await page.getByRole('button', { name: 'Rename', exact: true }).click()
	expect(await page.evaluate(() => window.__zoltraakTestApi!.getPages()[1].name)).toBe('PAGE 2')
})

test('renames sync to another tab and survive subsequent drawing changes', async ({ context, page }) => {
	const otherTab = await context.newPage()
	await otherTab.goto('/')
	await otherTab.waitForFunction(() => window.__zoltraakTestApi?.getCurrentToolId())
	await startRename(page)
	await page.getByRole('textbox', { name: 'File name', exact: true }).fill('Architecture')
	await page.keyboard.press('Enter')
	await expect.poll(() => otherTab.evaluate(() => window.__zoltraakTestApi!.getPages()[0].name)).toBe('Architecture')
	await expect.poll(() => otherTab.evaluate(() => window.__zoltraakTestApi!.getAppState().name)).toBe('Architecture')
	await page.keyboard.press('r')
	await page.mouse.move(220, 180)
	await page.mouse.down()
	await page.mouse.move(420, 320)
	await page.mouse.up()
	await expect.poll(() => otherTab.evaluate(() => window.__zoltraakTestApi!.getShapes().length)).toBe(1)
	await page.reload()
	await page.waitForFunction(() => window.__zoltraakTestApi?.getCurrentToolId())
	expect(await page.evaluate(() => window.__zoltraakTestApi!.getPages()[0].name)).toBe('Architecture')
	await expect.poll(() => page.evaluate(() => window.__zoltraakTestApi!.getShapes().length)).toBe(1)
})

test('a new drawing exports under its own name after a rename', async ({ page }) => {
	await startRename(page)
	await page.getByRole('textbox', { name: 'File name' }).fill('Architecture')
	await page.keyboard.press('Enter')

	await page.keyboard.press('Meta+K')
	await page.getByRole('option', { name: 'Create new page', exact: true }).click()
	await page.keyboard.press('r')
	await page.mouse.move(430, 280)
	await page.mouse.down()
	await page.mouse.move(590, 400)
	await page.mouse.up()
	await expect.poll(() => page.evaluate(() => window.__zoltraakTestApi!.getShapes().length)).toBe(1)

	// Capture the real Save to file suggestion without writing to the user's disk.
	await page.evaluate(() => {
		Object.defineProperty(window, 'showSaveFilePicker', {
			value: async ({ suggestedName }: { suggestedName: string }) => {
				sessionStorage.setItem('suggestedFilename', suggestedName)
				throw new DOMException('Cancelled', 'AbortError')
			},
		})
	})
	await page.getByTestId('main-menu-trigger').click()
	await page.getByText('Save to...', { exact: true }).click()
	await page.getByRole('button', { name: 'Save to file', exact: true }).click()
	expect(await page.evaluate(() => sessionStorage.getItem('suggestedFilename'))).toBe('Page 2.excalidraw')
})

test('rename and validation follow dark mode', async ({ page }, testInfo) => {
	await page.evaluate(() => window.__zoltraakTestApi!.updateScene({ appState: { theme: 'dark' } }))
	await startRename(page)
	const dialog = page.getByRole('dialog', { name: 'Rename file', exact: true })
	await expect(dialog).toHaveClass(/page-switcher--dark/)
	await expect(dialog).toHaveCSS('background-color', 'rgb(20, 20, 22)')
	await page.getByRole('textbox', { name: 'File name', exact: true }).fill(' ')
	await page.getByRole('button', { name: 'Rename', exact: true }).click()
	await expect(page.getByRole('alert')).toHaveCSS('color', 'rgb(255, 155, 145)')
	await page.screenshot({ path: testInfo.outputPath('rename-file-dark-error.png') })
})
