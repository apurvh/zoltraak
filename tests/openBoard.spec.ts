import { expect, test } from '@playwright/test'

test('a failed read leaves saved drawings intact and can be retried', async ({ page }) => {
	await page.goto('/')
	await page.waitForFunction(() => window.__zoltraakTestApi?.getCurrentToolId())
	await page.keyboard.press('Meta+k')
	await page.getByRole('textbox', { name: 'Search pages' }).fill('Interview')
	await page.getByRole('option', { name: /Create new page/ }).click()
	await page.keyboard.press('Meta+k')
	await page.getByRole('option', { name: 'Database', exact: true }).click()
	const id = await page.evaluate(() => window.__zoltraakTestApi!.getCurrentPageId())
	await expect.poll(() => page.evaluate(async () => {
		const modulePath = '/src/lib/document.ts'
		const { loadDocument, getCurrentPage } = await import(modulePath)
		return getCurrentPage(await loadDocument()).elements.length
	})).toBe(2)

	const errors: string[] = []
	page.on('pageerror', error => errors.push(error.message))
	await page.addInitScript(() => {
		const get = IDBObjectStore.prototype.get
		IDBObjectStore.prototype.get = function (...args) {
			if (this.name === 'documents' && this.transaction.mode === 'readonly' && !sessionStorage.allowRead) {
				const request = get.apply(this, args)
				this.transaction.abort()
				return request
			}
			return get.apply(this, args)
		}
	})
	await page.reload()
	await expect(page.getByRole('alert')).toContainText('Couldn’t open your saved drawings')
	await expect(page.locator('canvas.interactive')).toHaveCount(0)

	await page.evaluate(() => { sessionStorage.allowRead = '1' })
	await page.getByRole('button', { name: 'Try again' }).click()
	await expect.poll(() => page.evaluate(() => window.__zoltraakTestApi?.getShapes().length)).toBe(2)
	expect(await page.evaluate(() => window.__zoltraakTestApi!.getCurrentPageId())).toBe(id)
	expect(await page.evaluate(() => window.__zoltraakTestApi!.getPages().length)).toBe(2)
	expect(errors).toEqual([])
})

test('a blocked upgrade explains how to continue and opens the board when unblocked', async ({ context, page }) => {
	const oldTab = await context.newPage()
	await oldTab.route('**/old-version', route => route.fulfill({ contentType: 'text/html', body: '<title>Old version</title>' }))
	await oldTab.goto('/old-version')
	await oldTab.evaluate(() => new Promise<void>((resolve, reject) => {
		const request = indexedDB.open('zoltraak', 1)
		request.onupgradeneeded = () => request.result.createObjectStore('documents')
		request.onsuccess = () => {
			// An older tab can hold its connection open across an update.
			Object.assign(window, { oldConnection: request.result })
			resolve()
		}
		request.onerror = () => reject(request.error)
	}))

	await page.goto('/')
	await expect(page.getByRole('status').filter({ hasText: 'Close other Zoltraak tabs' })).toBeVisible()
	await expect(page.locator('canvas.interactive')).toHaveCount(0)
	await oldTab.close()
	await expect(page.locator('canvas.interactive')).toBeVisible()
})

test('saving a new blank board with an unchanged first page persists every page', async ({ page }) => {
	await page.route('**/storage-fixture', route => route.fulfill({ contentType: 'text/html', body: '<title>Fixture</title>' }))
	await page.goto('/storage-fixture')
	const result = await page.evaluate(async () => {
		const path = '/src/lib/document.ts'
		const { loadDocument, saveDocument, createBlankPage, withUpdatedAt } = await import(path) as typeof import('../src/lib/document')
		const previous = await loadDocument()
		const next = withUpdatedAt({ ...previous, pages: [...previous.pages, createBlankPage('Second page')] })
		await saveDocument(next, previous)
		const loaded = await loadDocument()
		return loaded.pages.map(page => ({ id: page.id, name: page.name }))
	})
	expect(result.map(page => page.name)).toEqual(['Page 1', 'Second page'])
	await page.goto('/')
	await expect(page.locator('canvas.interactive')).toBeVisible()
	expect(await page.evaluate(() => window.__zoltraakTestApi!.getPages().map(page => page.id))).toEqual(result.map(page => page.id))
})

test('a missing page record does not hide intact saved drawings or delete their data', async ({ page }) => {
	await page.goto('/')
	await page.waitForFunction(() => window.__zoltraakTestApi?.getCurrentToolId())
	await page.keyboard.press('Meta+k')
	await page.getByRole('option', { name: 'Database', exact: true }).click()
	const keptId = await page.evaluate(() => window.__zoltraakTestApi!.getCurrentPageId())
	await expect.poll(() => page.evaluate(async () => {
		const path = '/src/lib/document.ts'
		const { loadDocument, getCurrentPage } = await import(path)
		return getCurrentPage(await loadDocument()).elements.length
	})).toBe(2)
	await page.route('**/damaged-board', route => route.fulfill({ contentType: 'text/html', body: '<title>Fixture</title>' }))
	await page.goto('/damaged-board')
	await page.evaluate(async () => {
		const db = await new Promise<IDBDatabase>((resolve, reject) => {
			const open = indexedDB.open('zoltraak')
			open.onsuccess = () => resolve(open.result)
			open.onerror = () => reject(open.error)
		})
		const tx = db.transaction(['documents', 'files'], 'readwrite')
		const store = tx.objectStore('documents')
		const key = 'zoltraak-canvas'
		const get = store.get(key)
		get.onsuccess = () => store.put({ ...get.result, currentPageId: 'missing-page', pageIds: ['missing-page', ...get.result.pageIds] }, key)
		tx.objectStore('files').put({ pageId: 'missing-page', file: {
			id: 'orphan', dataURL: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>', mimeType: 'image/svg+xml', created: 1
		}}, ['missing-page', 'orphan'])
		await new Promise<void>((resolve, reject) => {
			tx.oncomplete = () => resolve()
			tx.onabort = () => reject(tx.error)
		})
		db.close()
	})
	await page.goto('/')
	await expect(page.locator('canvas.interactive')).toBeVisible()
	await expect(page.getByRole('status').filter({ hasText: 'page data was missing' })).toBeVisible()
	expect(await page.evaluate(() => window.__zoltraakTestApi!.getCurrentPageId())).toBe(keptId)
	await expect.poll(() => page.evaluate(() => window.__zoltraakTestApi?.getShapes().length)).toBe(2)
	// Editing a surviving page forces a regular save before reopening.
	await page.keyboard.press('r')
	await page.mouse.move(500, 200)
	await page.mouse.down()
	await page.mouse.move(680, 340)
	await page.mouse.up()
	await expect.poll(() => page.evaluate(async () => {
		const path = '/src/lib/document.ts'
		const { loadDocument, getCurrentPage } = await import(path)
		const board = await loadDocument()
		const missing = board.pages.find((page: any) => page.id === 'missing-page')
		return [getCurrentPage(board).elements.length, missing?.recoveredMissingPage, missing?.files.orphan?.dataURL]
	})).toEqual([3, true, 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>'])
	await page.reload()
	await expect.poll(() => page.evaluate(() => window.__zoltraakTestApi?.getShapes().length)).toBe(3)
	await expect(page.getByRole('status').filter({ hasText: 'page data was missing' })).toBeVisible()
})

test('an entirely missing board is explicitly labeled instead of silently reset', async ({ page }) => {
	await page.route('**/storage-fixture', route => route.fulfill({ contentType: 'text/html', body: '<title>Fixture</title>' }))
	await page.goto('/storage-fixture')
	await page.evaluate(async () => {
		const path = '/src/lib/document.ts'
		const { loadDocument } = await import(path)
		await loadDocument()
		const db = await new Promise<IDBDatabase>((resolve, reject) => {
			const request = indexedDB.open('zoltraak')
			request.onsuccess = () => resolve(request.result)
			request.onerror = () => reject(request.error)
		})
		const tx = db.transaction('documents', 'readwrite')
		tx.objectStore('documents').put({ schemaVersion: 1, updatedAt: 10, pageIds: ['missing-only'], currentPageId: 'missing-only' }, 'zoltraak-canvas')
		await new Promise<void>((resolve, reject) => {
			tx.oncomplete = () => resolve()
			tx.onabort = () => reject(tx.error)
		})
		db.close()
	})
	await page.goto('/')
	await expect(page.locator('canvas.interactive')).toBeVisible()
	await expect(page.getByRole('status').filter({ hasText: 'page data was missing' })).toBeVisible()
	expect(await page.evaluate(() => window.__zoltraakTestApi!.getCurrentPageId())).toBe('missing-only')
	expect(await page.evaluate(() => window.__zoltraakTestApi!.getPages()[0].name)).toContain('drawing data missing')
})

test('independent page creation from two stale snapshots survives reload', async ({ page }) => {
	await page.route('**/storage-fixture', route => route.fulfill({ contentType: 'text/html', body: '<title>Fixture</title>' }))
	await page.goto('/storage-fixture')
	const names = await page.evaluate(async () => {
		const path = '/src/lib/document.ts'
		const { loadDocument, saveDocument, createBlankPage } = await import(path) as typeof import('../src/lib/document')
		const base = await loadDocument()
		await saveDocument(base)
		const first = createBlankPage('First independent page')
		const second = createBlankPage('Second independent page')
		// A slower writer has a lower timestamp but commits after the newer writer.
		const a = { ...base, updatedAt: base.updatedAt + 2, currentPageId: first.id, pages: [...base.pages, first] }
		const b = { ...base, updatedAt: base.updatedAt + 1, currentPageId: second.id, pages: [...base.pages, second] }
		await saveDocument(a, base)
		await saveDocument(b, base)
		return (await loadDocument()).pages.map(page => page.name).sort()
	})
	expect(names).toEqual(['First independent page', 'Page 1', 'Second independent page'])
	await page.goto('/')
	await expect(page.locator('canvas.interactive')).toBeVisible()
	expect(await page.evaluate(() => window.__zoltraakTestApi!.getPages().map(page => page.name).sort())).toEqual(names)
})

test('divergent same-page writes retain both drawings and their images', async ({ page }) => {
	await page.route('**/storage-fixture', route => route.fulfill({ contentType: 'text/html', body: '<title>Fixture</title>' }))
	await page.goto('/storage-fixture')
	const result = await page.evaluate(async () => {
		const path = '/src/lib/document.ts'
		const { loadDocument, saveDocument } = await import(path) as typeof import('../src/lib/document')
		const base = await loadDocument()
		await saveDocument(base)
		const shape = (id: string) => ({ id, type: 'image', fileId: id, version: 1, versionNonce: 1, isDeleted: false }) as any
		const file = (id: string) => ({ id, dataURL: 'data:image/svg+xml,<svg/>', mimeType: 'image/svg+xml', created: 1 }) as any
		const a = { ...base, updatedAt: base.updatedAt + 2, pages: [{ ...base.pages[0], updatedAt: base.updatedAt + 2, revision: 'a', elements: [shape('a')], files: { a: file('a') } }] }
		const b = { ...base, updatedAt: base.updatedAt + 1, pages: [{ ...base.pages[0], updatedAt: base.updatedAt + 1, revision: 'b', elements: [shape('b')], files: { b: file('b') } }] }
		await saveDocument(a, base)
		const { conflicts } = await saveDocument(b, base)
		const board = await loadDocument()
		return { conflicts, pages: board.pages.map(p => ({ name: p.name, elements: p.elements.map(e => e.id), files: Object.keys(p.files) })) }
	})
	expect(result).toEqual({ conflicts: ['Page 1 (conflict copy)'], pages: [
		{ name: 'Page 1', elements: ['a'], files: ['a'] },
		{ name: 'Page 1 (conflict copy)', elements: ['b'], files: ['b'] },
	] })
})

test('unlisted committed pages and their attachments can be reopened', async ({ page }) => {
	await page.route('**/storage-fixture', route => route.fulfill({ contentType: 'text/html', body: '<title>Fixture</title>' }))
	await page.goto('/storage-fixture')
	const recovered = await page.evaluate(async () => {
		const path = '/src/lib/document.ts'
		const { loadDocument, saveDocument, createBlankPage } = await import(path) as typeof import('../src/lib/document')
		const base = await loadDocument()
		const unlisted = createBlankPage('Unlisted drawing')
		await saveDocument({ ...base, pages: [...base.pages, unlisted] })
		const db = await new Promise<IDBDatabase>((resolve, reject) => {
			const request = indexedDB.open('zoltraak')
			request.onsuccess = () => resolve(request.result)
			request.onerror = () => reject(request.error)
		})
		const tx = db.transaction(['documents', 'files'], 'readwrite')
		tx.objectStore('documents').put({ schemaVersion: 1, updatedAt: base.updatedAt, pageIds: [base.currentPageId], currentPageId: base.currentPageId }, 'zoltraak-canvas')
		tx.objectStore('files').put({ pageId: unlisted.id, file: { id: 'attachment', dataURL: 'data:image/svg+xml,<svg/>', mimeType: 'image/svg+xml', created: 1 } }, [unlisted.id, 'attachment'])
		await new Promise<void>((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onabort = () => reject(tx.error) })
		db.close()
		const loaded = await loadDocument()
		return loaded.pages.map(p => [p.name, Object.keys(p.files)])
	})
	expect(recovered).toEqual([['Page 1', []], ['Unlisted drawing', ['attachment']]])
	await page.goto('/')
	await expect(page.locator('canvas.interactive')).toBeVisible()
	expect(await page.evaluate(() => window.__zoltraakTestApi!.getPages().map(page => page.name))).toEqual(['Page 1', 'Unlisted drawing'])
})

test('a missing manifest does not hide existing committed page rows', async ({ page }) => {
	await page.route('**/storage-fixture', route => route.fulfill({ contentType: 'text/html', body: '<title>Fixture</title>' }))
	await page.goto('/storage-fixture')
	const recovered = await page.evaluate(async () => {
		const path = '/src/lib/document.ts'
		const { loadDocument, saveDocument } = await import(path) as typeof import('../src/lib/document')
		const board = await loadDocument()
		await saveDocument(board)
		const db = await new Promise<IDBDatabase>((resolve, reject) => {
			const request = indexedDB.open('zoltraak')
			request.onsuccess = () => resolve(request.result)
			request.onerror = () => reject(request.error)
		})
		const tx = db.transaction('documents', 'readwrite')
		tx.objectStore('documents').delete('zoltraak-canvas')
		await new Promise<void>((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onabort = () => reject(tx.error) })
		db.close()
		return [board.currentPageId, (await loadDocument()).currentPageId]
	})
	expect(recovered[1]).toBe(recovered[0])
	await page.goto('/')
	await expect(page.locator('canvas.interactive')).toBeVisible()
	expect(await page.evaluate(() => window.__zoltraakTestApi!.getCurrentPageId())).toBe(recovered[0])
})
