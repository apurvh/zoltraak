import type { ZoltraakDocument, ZoltraakPage } from './document'

export type DocumentPatch = {
	sourceTabId: string
	updatedAt: number
	currentPageId: string
	pageIds: string[]
	addedPageIds?: string[]
	removedPageIds?: string[]
	pages: Array<ZoltraakPage & { fileIds: string[]; baseSceneRevision?: string; sceneChanged?: boolean }>
}

function sceneRevision(page: ZoltraakPage) {
	return JSON.stringify(page.elements.map(element => [element.id, element.version, element.versionNonce, element.isDeleted]))
}

export function createDocumentPatch(document: ZoltraakDocument, previous: ZoltraakDocument | undefined, sourceTabId: string): DocumentPatch {
	const previousPages = new Map(previous?.pages.map((page) => [page.id, page]))
	return {
		sourceTabId, updatedAt: document.updatedAt, currentPageId: document.currentPageId,
		pageIds: document.pages.map((page) => page.id),
		// Explicit deltas distinguish removal from pages the sender never saw.
		addedPageIds: document.pages.filter(page => !previousPages.has(page.id)).map(page => page.id),
		removedPageIds: previous?.pages.filter(page => !document.pages.some(next => next.id === page.id)).map(page => page.id) ?? [],
		pages: document.pages.filter((page) => page !== previousPages.get(page.id)).map((page) => ({
			...page,
			fileIds: Object.keys(page.files),
			baseSceneRevision: previousPages.has(page.id) ? sceneRevision(previousPages.get(page.id)!) : undefined,
			sceneChanged: !previousPages.has(page.id) || sceneRevision(page) !== sceneRevision(previousPages.get(page.id)!),
			files: Object.fromEntries(Object.entries(page.files).filter(([id, file]) => file !== previousPages.get(page.id)?.files[id])),
		})),
	}
}

export function isDocumentPatch(value: unknown): value is DocumentPatch {
	if (!value || typeof value !== 'object') return false
	const patch = value as DocumentPatch
	return typeof patch.sourceTabId === 'string' && typeof patch.updatedAt === 'number' &&
		typeof patch.currentPageId === 'string' && Array.isArray(patch.pageIds) &&
		patch.pageIds.every((id) => typeof id === 'string') &&
		[patch.addedPageIds, patch.removedPageIds].every(ids => ids === undefined || (Array.isArray(ids) && ids.every(id => typeof id === 'string'))) &&
		Array.isArray(patch.pages) &&
		patch.pages.every((page) => page && typeof page.id === 'string' && typeof page.updatedAt === 'number' &&
			Array.isArray(page.elements) && Array.isArray(page.fileIds) && !!page.files && !!page.appState)
}

export function applyDocumentPatch(document: ZoltraakDocument, patch: DocumentPatch): ZoltraakDocument {
	const isNewer = patch.updatedAt > document.updatedAt
	const pages = new Map(document.pages.map((page) => [page.id, page]))
	const sharedBase = patch.pageIds.some(id => pages.has(id) && !patch.addedPageIds?.includes(id))
	const added = new Set(patch.addedPageIds ?? [])
	// Older additions are valid if they were made from a shared board. An old
	// snapshot after an explicit reset must not bring deleted pages back.
	if (isNewer) for (const id of patch.removedPageIds ?? []) pages.delete(id)
	for (const changedPage of patch.pages) {
		const previous = pages.get(changedPage.id)
		if (!previous && !isNewer && !(sharedBase && added.has(changedPage.id))) continue
		const baseMatches = previous && changedPage.baseSceneRevision !== undefined &&
			sceneRevision(previous) === changedPage.baseSceneRevision
		// Local viewport-only updates may have a later timestamp than a genuine
		// remote edit. Accept the edit if its underlying scene revision matches.
		if (previous && previous.updatedAt > changedPage.updatedAt &&
			!(changedPage.sceneChanged && baseMatches)) continue
		const { fileIds, files: changedFiles, baseSceneRevision: _base, sceneChanged, ...page } = changedPage
		// A viewport-only patch must never replace a different drawing.
		if (previous && sceneChanged === false && !baseMatches) {
			pages.set(page.id, { ...previous, appState: page.appState, updatedAt: Math.max(page.updatedAt, previous.updatedAt) })
			continue
		}
		const files = { ...previous?.files, ...changedFiles }
		pages.set(page.id, { ...page, updatedAt: Math.max(page.updatedAt, previous?.updatedAt ?? 0), files: Object.fromEntries(fileIds.filter((id) => files[id]).map((id) => [id, files[id]])) })
	}
	if (!pages.size) return document
	return {
		...document,
		updatedAt: Math.max(document.updatedAt, patch.updatedAt),
		currentPageId: isNewer && pages.has(patch.currentPageId) ? patch.currentPageId : pages.has(document.currentPageId) ? document.currentPageId : [...pages.keys()][0] ?? document.currentPageId,
		pages: [...pages.values()],
	}
}
