import { expect, test } from '@playwright/test'
import { createBlankPage, createDefaultDocument, withPageScene, withUpdatedAt } from '../src/lib/document'
import { applyDocumentPatch, createDocumentPatch } from '../src/lib/documentSync'

test('page patches keep unchanged pages and images without sending them again', () => {
	const original = createDefaultDocument()
	original.pages.push(createBlankPage('Other page'))
	const file = { id: 'image', dataURL: 'data:image/svg+xml,<svg/>', mimeType: 'image/svg+xml', created: 1 } as any
	original.pages[0].files = { image: file }
	const next = withUpdatedAt(withPageScene(original, original.currentPageId, [], { theme: 'dark' }, { image: file }))
	const patch = createDocumentPatch(next, original, 'sender')
	expect(patch.pages).toHaveLength(1)
	expect(patch.pages[0].files).toEqual({})
	const received = applyDocumentPatch(original, patch)
	expect(received.pages[0].files.image).toBe(file)
	expect(received.pages[0].appState.theme).toBe('dark')
	expect(received.pages[1]).toBe(original.pages[1])
})

test('a reset patch removes old pages and their images', () => {
	const original = createDefaultDocument()
	original.pages.push(createBlankPage('Other page'))
	const reset = withUpdatedAt({ ...createDefaultDocument(), updatedAt: original.updatedAt })
	const patch = createDocumentPatch(reset, original, 'sender')
	expect(applyDocumentPatch(original, patch)).toEqual(reset)
	// A delayed message from another tab must not bring the deleted page back.
	expect(applyDocumentPatch(reset, createDocumentPatch(original, undefined, 'stale-tab'))).toEqual(reset)
})

test('concurrent additions preserve both pages even when the sender is newer', () => {
	const original = createDefaultDocument()
	const a = createBlankPage('A')
	const b = createBlankPage('B')
	const local = { ...original, updatedAt: original.updatedAt + 1, currentPageId: a.id, pages: [...original.pages, a] }
	const remote = { ...original, updatedAt: original.updatedAt + 2, currentPageId: b.id, pages: [...original.pages, b] }
	expect(applyDocumentPatch(local, createDocumentPatch(remote, original, 'second-tab')).pages.map(page => page.id).sort())
		.toEqual([original.currentPageId, a.id, b.id].sort())
	expect(applyDocumentPatch(remote, createDocumentPatch(local, original, 'first-tab')).pages.map(page => page.id).sort())
		.toEqual([original.currentPageId, a.id, b.id].sort())
})

test('a newer viewport snapshot must not hide a genuine remote drawing revision', () => {
	const original = createDefaultDocument()
	const page = original.pages[0]
	const local = { ...original, updatedAt: original.updatedAt + 5, pages: [{ ...page, updatedAt: page.updatedAt + 5, appState: { scrollX: 10 } }] }
	const shape = { id: 'drawing', version: 1, versionNonce: 1, isDeleted: false } as any
	const remote = { ...original, updatedAt: original.updatedAt + 1, pages: [{ ...page, updatedAt: page.updatedAt + 1, elements: [shape] }] }
	expect(applyDocumentPatch(local, createDocumentPatch(remote, original, 'remote')).pages[0].elements).toEqual([shape])
	expect(applyDocumentPatch(remote, createDocumentPatch(local, original, 'local')).pages[0].elements).toEqual([shape])
})
