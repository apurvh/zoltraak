import { expect, test, type Page } from '@playwright/test'

async function readView(page: Page) {
	return page.evaluate(() => {
		const api = window.__zoltraakTestApi!
		const state = api.getAppState()
		return {
			zoom: state.zoom.value,
			x: state.width / (2 * state.zoom.value) - state.scrollX,
			y: state.height / (2 * state.zoom.value) - state.scrollY,
			tool: api.getCurrentToolId(),
			selected: api.getSelectedShapeIds(),
		}
	})
}

test.describe('T7: z toggles actual size and fit', () => {
	test.use({ viewport: { width: 1280, height: 720 } })

	test.beforeEach(async ({ page }) => {
		await page.goto('/')
		await page.waitForFunction(() => window.__zoltraakTestApi?.getCurrentToolId())
		await page.mouse.click(100, 100)
	})

	async function draw(page: Page, right = 2400) {
		await page.keyboard.press('r')
		await page.mouse.move(220, 180)
		await page.mouse.down()
		await page.mouse.move(420, 320)
		await page.mouse.up()
		await expect.poll(() => page.evaluate(() => window.__zoltraakTestApi!.getShapes().length)).toBe(1)
		await page.evaluate(right => {
			const api = window.__zoltraakTestApi!
			const shape = api.getShapes()[0].props
			api.updateScene({
				elements: [
					{ ...shape, id: 'left', x: 0, y: 0 },
					{ ...shape, id: 'middle', x: 400, y: 200 },
					{ ...shape, id: 'right', x: right - 200, y: 400 },
				],
				appState: { scrollX: 125, scrollY: -75, selectedElementIds: {} },
			})
		}, right)
		await expect.poll(() => readView(page)).toMatchObject({ x: 515, y: 435, selected: [] })
	}

	test('empty canvas resets like the Reset Zoom button', async ({ page }) => {
		for (const value of [0.5, 1, 2]) {
			const seed = () => page.evaluate(value => window.__zoltraakTestApi!.updateScene({
				appState: { zoom: { value }, scrollX: 125, scrollY: -75 },
			}), value)
			await seed()
			await expect.poll(() => readView(page)).toMatchObject({ zoom: value })
			await page.getByRole('button', { name: 'Reset zoom', exact: true }).click()
			await expect.poll(() => readView(page)).toMatchObject({ zoom: 1 })
			const reset = await readView(page)
			await seed()
			await expect.poll(() => readView(page)).toMatchObject({ zoom: value })
			await page.keyboard.press('z')
			await expect.poll(() => readView(page)).toEqual(reset)
		}
	})

	test('fits with padding and restores the previous 100% view', async ({ page }) => {
		await draw(page)
		const before = await readView(page)
		await page.keyboard.press('z')
		await expect.poll(() => readView(page)).toEqual({ ...before, zoom: 0.5, x: 1200, y: 270 })
		await page.keyboard.press('z')
		await expect.poll(() => readView(page)).toEqual(before)
	})

	test('a second press reverses the animation, and reduced motion skips it', async ({ page }) => {
		await draw(page)
		const before = await readView(page)
		const now = Date.now()
		await page.clock.install({ time: now })
		await page.clock.pauseAt(now + 10000)
		await page.keyboard.press('z')
		await page.clock.runFor(80)
		const halfway = await readView(page)
		expect(halfway.zoom).toBeGreaterThan(0.5)
		expect(halfway.zoom).toBeLessThan(1)
		await page.keyboard.press('z')
		await page.clock.runFor(200)
		await expect.poll(() => readView(page)).toEqual(before)
		await page.emulateMedia({ reducedMotion: 'reduce' })
		await page.keyboard.press('z')
		await expect.poll(() => readView(page)).toMatchObject({ zoom: 0.5, x: 1200, y: 270 })
	})

	test('fits everything and centers the current selection at 100%', async ({ page }) => {
		await draw(page)
		await page.evaluate(() => window.__zoltraakTestApi!.updateScene({
			appState: { selectedElementIds: { right: true }, zoom: { value: 2 } },
		}))
		await page.keyboard.press('z')
		await expect.poll(() => readView(page)).toMatchObject({ zoom: 1, x: 2300, y: 470, selected: ['right'] })
		await page.keyboard.press('z')
		await expect.poll(() => readView(page)).toMatchObject({ zoom: 0.5, x: 1200, y: 270, selected: ['right'] })
		await page.evaluate(() => window.__zoltraakTestApi!.updateScene({
			appState: { selectedElementIds: { left: true, middle: true } },
		}))
		await page.keyboard.press('z')
		await expect.poll(() => readView(page)).toMatchObject({ zoom: 1, x: 300, y: 170, selected: ['left', 'middle'] })
	})

	test('a drawing that just fits stays at 100% and toggles positions', async ({ page }) => {
		await draw(page, 1260)
		const before = await readView(page)
		await page.keyboard.press('z')
		await expect.poll(() => readView(page)).toEqual({ ...before, x: 630, y: 270 })
		await page.keyboard.press('z')
		await expect.poll(() => readView(page)).toEqual(before)
	})

	test('stops at 10% for oversized drawings', async ({ page }) => {
		await draw(page, 20000)
		await page.keyboard.press('z')
		await expect.poll(() => readView(page)).toMatchObject({ zoom: 0.1, x: 10000, y: 270 })
	})

	test('manual pan or zoom discards the saved position', async ({ page }) => {
		await draw(page)
		for (const change of [{ scrollX: -100 }, { zoom: { value: 0.25 } }]) {
			await page.keyboard.press('z')
			await expect.poll(() => readView(page)).toMatchObject({ zoom: 0.5, x: 1200 })
			await page.evaluate(appState => window.__zoltraakTestApi!.updateScene({ appState }), change)
			await expect.poll(() => readView(page)).not.toMatchObject({ zoom: 0.5, x: 1200 })
			const moved = await readView(page)
			await page.keyboard.press('z')
			await expect.poll(() => readView(page)).toEqual({ ...moved, zoom: 1 })
		}
	})
})

test('T7: both Command+K and Ctrl+K open the page switcher', async ({ page }) => {
	await page.goto('/')
	await page.waitForFunction(() => window.__zoltraakTestApi?.getCurrentToolId())
	await page.mouse.click(100, 100)
	for (const shortcut of ['Meta+k', 'Control+k']) {
		await page.keyboard.press(shortcut)
		await expect(page.getByPlaceholder('Search pages...')).toBeFocused()
		await page.keyboard.press('Escape')
		await expect(page.getByPlaceholder('Search pages...')).not.toBeVisible()
	}
})

for (const { key, imageId, start, end } of [
	{ key: 's', imageId: 'stick-user', start: { x: 220, y: 180 }, end: { x: 420, y: 380 } },
	{ key: 'd', imageId: 'database', start: { x: 520, y: 420 }, end: { x: 320, y: 220 } },
	{ key: 'q', imageId: 'queue', start: { x: 220, y: 180 }, end: { x: 420, y: 276 } },
	{ key: 'c', imageId: 'cache', start: { x: 220, y: 180 }, end: { x: 420, y: 380 } },
]) {
	const fileId = `default-image-${imageId}${imageId === 'cache' ? '-v2' : ''}`
	test(`T7: ${key} draws the bundled ${imageId} with native image placement`, async ({ page }) => {
		await page.goto('/')
		await page.waitForFunction(() => window.__zoltraakTestApi?.getCurrentToolId())
		await page.evaluate(() => window.__zoltraakTestApi!.resetDocument())
		await page.mouse.click(100, 100)
		await page.keyboard.press(key)
		await expect.poll(() => page.evaluate(() => window.__zoltraakTestApi!.getCurrentToolId())).toBe('image')
		await expect.poll(() => page.evaluate(() => window.__zoltraakTestApi!.getAppState().pendingImageElementId)).toBeTruthy()

		await page.mouse.move(start.x, start.y)
		await page.mouse.down()
		await page.mouse.move(end.x, end.y, { steps: 5 })
		// The image is visible and sized during the drag.
		await expect.poll(() => page.evaluate(() => window.__zoltraakTestApi!.getShapes()[0]?.props.width)).toBeGreaterThan(100)
		await page.mouse.up()

		await expect.poll(() => page.evaluate(() => window.__zoltraakTestApi!.getShapes().filter((shape) => shape.type === 'image').map((shape) => ({
			type: shape.type,
			fileId: shape.props.fileId,
			customData: shape.props.customData,
			x: shape.props.x,
			y: shape.props.y,
			width: shape.props.width,
			height: shape.props.height,
		})))).toEqual([{
			type: 'image',
			fileId,
			customData: expect.objectContaining({ defaultImageId: imageId }),
			x: expect.closeTo(Math.min(start.x, end.x), 2),
			y: expect.closeTo(Math.min(start.y, end.y), 2),
			width: expect.closeTo(Math.abs(end.x - start.x), 2),
			height: expect.closeTo(Math.abs(end.y - start.y), 2),
		}])
		await expect.poll(() => page.evaluate(() => ({
			tool: window.__zoltraakTestApi!.getCurrentToolId(),
			selectedCount: window.__zoltraakTestApi!.getSelectedShapeIds().length,
		}))).toEqual({ tool: 'selection', selectedCount: imageId === 'stick-user' ? 1 : 2 })
		const expectedCount = imageId === 'stick-user' ? 1 : 2

		await page.getByRole('button', { name: 'Undo', exact: true }).click()
		await expect.poll(() => page.evaluate(() => window.__zoltraakTestApi!.getShapes().length)).toBe(0)
		await page.getByRole('button', { name: 'Redo', exact: true }).click()
		await expect.poll(() => page.evaluate(() => window.__zoltraakTestApi!.getShapes().length)).toBe(expectedCount)
		await page.reload()
		await page.waitForFunction(() => window.__zoltraakTestApi?.getCurrentToolId())
		await expect.poll(() => page.evaluate(() => window.__zoltraakTestApi!.getShapes()[0]?.props.fileId)).toBe(fileId)
	})
}

test('T7: image shortcuts can be replaced or cancelled and do not intercept typing', async ({ page }) => {
	await page.goto('/')
	await page.waitForFunction(() => window.__zoltraakTestApi?.getCurrentToolId())
	await page.mouse.click(100, 100)
	await page.keyboard.press('s')
	await page.keyboard.press('d')
	await expect.poll(() => page.evaluate(() => window.__zoltraakTestApi!.getShapes().map((shape) => shape.props.fileId))).toEqual(['default-image-database'])
	await page.keyboard.press('Escape')
	await expect.poll(() => page.evaluate(() => window.__zoltraakTestApi!.getShapes().length)).toBe(0)
	await page.keyboard.press('q')
	await expect.poll(() => page.evaluate(() => window.__zoltraakTestApi!.getShapes().map((shape) => shape.props.fileId))).toEqual(['default-image-queue'])
	await page.keyboard.press('c')
	await expect.poll(() => page.evaluate(() => window.__zoltraakTestApi!.getShapes().map((shape) => shape.props.fileId))).toEqual(['default-image-cache-v2'])
	await page.keyboard.press('Escape')
	await expect.poll(() => page.evaluate(() => window.__zoltraakTestApi!.getShapes().length)).toBe(0)

	await page.keyboard.press('s')
	await page.keyboard.press('r')
	await expect.poll(() => page.evaluate(() => ({
		tool: window.__zoltraakTestApi!.getCurrentToolId(),
		count: window.__zoltraakTestApi!.getShapes().length,
	}))).toEqual({ tool: 'rectangle', count: 0 })

	await page.keyboard.press('d')
	await page.reload()
	await page.waitForFunction(() => window.__zoltraakTestApi?.getCurrentToolId())
	await expect.poll(() => page.evaluate(() => window.__zoltraakTestApi!.getShapes().length)).toBe(0)
	await page.evaluate(() => window.__zoltraakTestApi!.updateScene({ appState: { zoom: { value: 0.5 } } }))

	await page.keyboard.press('Meta+k')
	const search = page.getByPlaceholder('Search pages...')
	await search.pressSequentially('rasdqcz')
	await expect(search).toHaveValue('rasdqcz')
	await expect.poll(() => page.evaluate(() => window.__zoltraakTestApi!.getShapes().length)).toBe(0)
	expect(await page.evaluate(() => window.__zoltraakTestApi!.getAppState().zoom.value)).toBe(0.5)
})

test('T7: changing pages cancels an image that has not been placed', async ({ page }) => {
	await page.goto('/')
	await page.waitForFunction(() => window.__zoltraakTestApi?.getCurrentToolId())
	await page.mouse.click(100, 100)
	await page.keyboard.press('d')
	await page.keyboard.press('Meta+k')
	await page.getByRole('option', { name: /Create new page/ }).click()
	await expect.poll(() => page.evaluate(() => ({
		tool: window.__zoltraakTestApi!.getCurrentToolId(),
		count: window.__zoltraakTestApi!.getShapes().length,
	}))).toEqual({ tool: 'selection', count: 0 })
	await page.keyboard.press('Meta+k')
	await page.getByPlaceholder('Search pages...').fill('Page 1')
	await page.keyboard.press('Enter')
	await expect.poll(() => page.evaluate(() => window.__zoltraakTestApi!.getShapes().length)).toBe(0)
})
