import type { AppState, BinaryFiles } from '@excalidraw/excalidraw/types'
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types'
import { openDB, type DBSchema, type IDBPDatabase, type IDBPTransaction } from 'idb'

const DB_NAME = 'zoltraak'
const DB_VERSION = 2
const DOCUMENT_STORE = 'documents'
const DOCUMENT_KEY = 'zoltraak-canvas'

export type StoredAppState = Partial<
	Pick<
		AppState,
		| 'currentItemBackgroundColor'
		| 'currentItemEndArrowhead'
		| 'currentItemFillStyle'
		| 'currentItemFontFamily'
		| 'currentItemFontSize'
		| 'currentItemOpacity'
		| 'currentItemRoughness'
		| 'currentItemRoundness'
		| 'currentItemStrokeColor'
		| 'currentItemStrokeStyle'
		| 'currentItemStrokeWidth'
		| 'gridModeEnabled'
		| 'name'
		| 'scrollX'
		| 'scrollY'
		| 'theme'
		| 'viewBackgroundColor'
		| 'zenModeEnabled'
		| 'zoom'
	>
>

export type ZoltraakPage = {
	id: string
	name: string
	updatedAt: number
	// Unique revision distinguishes commits even if two tabs share a millisecond.
	revision?: string
	sceneRevision?: string
	// A missing page record cannot be reconstructed from its ID or image attachments.
	recoveredMissingPage?: true
	elements: readonly ExcalidrawElement[]
	appState: StoredAppState
	files: BinaryFiles
}

export type ZoltraakDocument = {
	schemaVersion: 1
	updatedAt: number
	currentPageId: string
	pages: ZoltraakPage[]
}

export type PageSummary = {
	id: string
	name: string
	updatedAt: number
}

type StoredDocument = Omit<ZoltraakDocument, 'pages'> & { pageIds: string[] }
type LegacyPage = Omit<ZoltraakPage, 'updatedAt'> & { updatedAt?: number }
type LegacyDocument = Omit<ZoltraakDocument, 'pages' | 'updatedAt'> & { pages: LegacyPage[]; updatedAt?: number }

interface ZoltraakDb extends DBSchema {
	[DOCUMENT_STORE]: {
		key: string
		value: StoredDocument | LegacyDocument
	}
	pages: {
		key: string
		value: Omit<ZoltraakPage, 'files'>
	}
	files: {
		key: [string, string]
		value: { pageId: string; file: BinaryFiles[string] }
		indexes: { byPage: string }
	}
}

function createId() {
	return globalThis.crypto?.randomUUID?.() ?? `page-${Date.now()}-${Math.random().toString(36).slice(2)}`
}

export function createBlankPage(name: string): ZoltraakPage {
	return {
		id: createId(),
		name,
		updatedAt: Date.now(),
		revision: createId(),
		sceneRevision: '[]',
		elements: [],
		appState: {
			currentItemEndArrowhead: 'triangle_outline',
			currentItemRoughness: 0.5,
			currentItemRoundness: 'round',
			viewBackgroundColor: '#ffffff',
		},
		files: {},
	}
}

export function createDefaultDocument(): ZoltraakDocument {
	const firstPage = createBlankPage('Page 1')

	return {
		schemaVersion: 1,
		updatedAt: Date.now(),
		currentPageId: firstPage.id,
		pages: [firstPage],
	}
}

export function withUpdatedAt(document: ZoltraakDocument): ZoltraakDocument {
	return {
		...document,
		updatedAt: Math.max(Date.now(), document.updatedAt + 1),
	}
}

export function getCurrentPage(document: ZoltraakDocument) {
	return document.pages.find((page) => page.id === document.currentPageId) ?? document.pages[0]
}

export function getPageSummaries(document: ZoltraakDocument): PageSummary[] {
	return document.pages.map((page) => ({ id: page.id, name: page.name, updatedAt: page.updatedAt }))
}

export function getNextPageName(pages: PageSummary[]) {
	const usedNames = new Set(pages.map((page) => page.name))
	let index = pages.length + 1

	while (usedNames.has(`Page ${index}`)) {
		index += 1
	}

	return `Page ${index}`
}

export function getPageNameError(pages: PageSummary[], pageId: string, name: string): string | null {
	const trimmedName = name.trim()
	if (!trimmedName) return 'Enter a file name.'
	if (/[\u0000-\u001f\u007f]/.test(trimmedName)) return 'File names cannot contain control characters.'
	if (pages.some((page) => page.id !== pageId && page.name.trim().toLowerCase() === trimmedName.toLowerCase())) {
		return 'A page with this name already exists.'
	}
	return null
}

export function serializeAppState(appState: AppState): StoredAppState {
	return {
		currentItemBackgroundColor: appState.currentItemBackgroundColor,
		currentItemEndArrowhead: appState.currentItemEndArrowhead,
		currentItemFillStyle: appState.currentItemFillStyle,
		currentItemFontFamily: appState.currentItemFontFamily,
		currentItemFontSize: appState.currentItemFontSize,
		currentItemOpacity: appState.currentItemOpacity,
		currentItemRoughness: appState.currentItemRoughness,
		currentItemRoundness: appState.currentItemRoundness,
		currentItemStrokeColor: appState.currentItemStrokeColor,
		currentItemStrokeStyle: appState.currentItemStrokeStyle,
		currentItemStrokeWidth: appState.currentItemStrokeWidth,
		gridModeEnabled: appState.gridModeEnabled,
		name: appState.name,
		scrollX: appState.scrollX,
		scrollY: appState.scrollY,
		theme: appState.theme,
		viewBackgroundColor: appState.viewBackgroundColor,
		zenModeEnabled: appState.zenModeEnabled,
		zoom: appState.zoom,
	}
}

function referencedFileIds(elements: readonly ExcalidrawElement[], includeDeleted: boolean) {
	const ids = new Set<string>()
	for (const element of elements) {
		if (element.type === 'image' && element.fileId && (includeDeleted || !element.isDeleted)) ids.add(element.fileId)
	}
	return ids
}

function unambiguousFile(pages: ZoltraakPage[], id: string, source?: BinaryFiles[string]) {
	for (const page of pages) {
		const file = page.files[id]
		if (!file) continue
		if (source && (file.dataURL !== source.dataURL || file.mimeType !== source.mimeType)) return undefined
		source ??= file
	}
	return source
}

export function getPageFiles(
	elements: readonly ExcalidrawElement[],
	editorFiles: BinaryFiles,
	page: ZoltraakPage,
	pages: ZoltraakPage[]
): BinaryFiles {
	const files: BinaryFiles = {}
	let previousImages: Set<string> | undefined
	for (const element of elements) {
		if (element.type !== 'image' || element.isDeleted || !element.fileId) continue
		let file: BinaryFiles[string] | undefined = page.files[element.fileId]
		const incoming = editorFiles[element.fileId]
		if (!file && incoming) {
			previousImages ??= referencedFileIds(page.elements, false)
			// The editor shares a file cache across pages. An existing broken image may
			// share its ID with unrelated bytes from a page that was opened earlier.
			file = previousImages.has(element.fileId) ? unambiguousFile(pages, element.fileId, incoming) : incoming
		}
		if (file) files[element.fileId] = file
	}
	// Legacy pages can have attachments without an image element. Keep those on their original page.
	const missingIds = Object.keys(page.files).filter((id) => !files[id])
	if (missingIds.length) {
		const previousIds = referencedFileIds(page.elements, true)
		for (const id of missingIds) {
			if (!previousIds.has(id)) files[id] = page.files[id]
		}
	}
	return files
}

export function withPageScene(
	document: ZoltraakDocument,
	pageId: string,
	elements: readonly ExcalidrawElement[],
	appState: StoredAppState,
	files: BinaryFiles
): ZoltraakDocument {
	return {
		...document,
		pages: document.pages.map((page) =>
			page.id === pageId
				? { ...page, updatedAt: Math.max(Date.now(), page.updatedAt + 1), revision: createId(), sceneRevision: getSceneRevision(elements), elements: [...elements], appState, files: { ...files } }
				: page
		),
	}
}

function normalizeDocument(document: ZoltraakDocument): ZoltraakDocument {
	if (!document.pages.length) throw new Error('The saved board has no pages.')
	const updatedAt = document.updatedAt ?? 0

	return {
		...document,
		updatedAt,
		pages: document.pages.map((page) => ({
			...page,
			updatedAt: page.updatedAt ?? updatedAt,
		})),
	}
}

let database: Promise<IDBPDatabase<ZoltraakDb>> | undefined

let upgradeBlocked = false
const blockedListeners = new Set<() => void>()

function getDb() {
	if (database) return database
	database = openDB<ZoltraakDb>(DB_NAME, DB_VERSION, {
		blocked() {
			upgradeBlocked = true
			for (const notify of blockedListeners) notify()
		},
		upgrade(db) {
			upgradeBlocked = false
			if (!db.objectStoreNames.contains(DOCUMENT_STORE)) {
				db.createObjectStore(DOCUMENT_STORE)
			}
			if (!db.objectStoreNames.contains('pages')) db.createObjectStore('pages')
			if (!db.objectStoreNames.contains('files')) {
				db.createObjectStore('files').createIndex('byPage', 'pageId')
			}
		},
		blocking() {
			void database?.then((db) => db.close())
			database = undefined
		},
		terminated() { database = undefined },
	}).catch((error) => {
		upgradeBlocked = false
		database = undefined
		throw error
	})
	return database
}

export async function loadDocument(onBlocked?: () => void): Promise<ZoltraakDocument> {
	if (onBlocked) {
		blockedListeners.add(onBlocked)
		if (upgradeBlocked) onBlocked()
	}
	let db: IDBPDatabase<ZoltraakDb>
	try {
		db = await getDb()
	} finally {
		if (onBlocked) blockedListeners.delete(onBlocked)
	}
	// Keep metadata, pages and images in one snapshot if another tab saves during loading.
	const transaction = db.transaction(['documents', 'pages', 'files'])
	const [document] = await Promise.all([readSavedBoard(transaction), transaction.done])
	return document
}

async function readSavedBoard(transaction: IDBPTransaction<ZoltraakDb, ['documents', 'pages', 'files'], 'readonly'>) {
	let stored = await transaction.objectStore(DOCUMENT_STORE).get(DOCUMENT_KEY)
	const hadManifest = !!stored
	if (!stored) {
		const ids = await transaction.objectStore('pages').getAllKeys()
		if (!ids.length) return createDefaultDocument()
		// A missing manifest is not proof that the page store is empty.
		stored = { schemaVersion: 1, updatedAt: 0, currentPageId: ids[0], pageIds: ids }
	}
	if ('pages' in stored) {
		await transaction.done
		const migrated = await migrateLegacyBoard(transaction.db)
		// Another tab may have finished the migration while we waited for the writer.
		return migrated ?? loadDocument()
	}
	const document = await readSplitBoard(transaction, stored)
	if (!hadManifest || !findImageRepairs(document.pages).length) return document
	await transaction.done
	return repairStoredImages(transaction.db)
}

async function readSplitBoard(
	transaction: IDBPTransaction<ZoltraakDb, ['documents', 'pages', 'files'], 'readonly' | 'readwrite'>,
	stored: StoredDocument
) {
	// An older writer could commit a page row without listing it in the manifest.
	// Recover actual rows rather than leave whole drawings inaccessible.
	const pageStore = transaction.objectStore('pages')
	const knownIds = new Set(stored.pageIds)
	const extraIds = (await pageStore.getAllKeys()).filter((id) => !knownIds.has(id))
	const pageIds = [...stored.pageIds, ...extraIds]
	const [pages, files] = await Promise.all([
		Promise.all(pageIds.map((id) => pageStore.get(id))),
		transaction.objectStore('files').getAll(),
	])
	const filesByPage = groupFilesByPage(files)
	const { pageIds: _pageIds, ...metadata } = stored
	// One missing row must not prevent access to every other saved drawing. Keep
	// its original ID and any surviving attachments; never pretend the missing
	// drawing was recovered or discard the remaining pages.
	const recoveredPages = pages.map((page, index): ZoltraakPage => {
		const id = pageIds[index]
		return page
			? { ...page, files: filesByPage.get(id) ?? {} }
			: { ...createBlankPage('Recovered page (drawing data missing)'), id, updatedAt: 0,
				recoveredMissingPage: true, files: filesByPage.get(id) ?? {} }
	})
	const current = pages.find((page) => page?.id === metadata.currentPageId)
	const document = normalizeDocument({ ...metadata, pages: recoveredPages })
	for (const page of recoveredPages) document.updatedAt = Math.max(document.updatedAt, page.updatedAt)
	document.currentPageId = current?.id ?? recoveredPages.find((page) => !page.recoveredMissingPage)?.id ?? recoveredPages[0].id
	return document
}

function groupFilesByPage(rows: ZoltraakDb['files']['value'][]) {
	const filesByPage = new Map<string, BinaryFiles>()
	for (const { pageId, file } of rows) {
		const files = filesByPage.get(pageId) ?? {}
		files[file.id] = file
		filesByPage.set(pageId, files)
	}
	return filesByPage
}

async function migrateLegacyBoard(db: IDBPDatabase<ZoltraakDb>) {
	const tx = db.transaction(['documents', 'pages', 'files'], 'readwrite')
	try {
		const documents = tx.objectStore('documents')
		const pages = tx.objectStore('pages')
		const files = tx.objectStore('files')
		const legacy = await documents.get(DOCUMENT_KEY)
		if (!legacy || !('pages' in legacy)) {
			await tx.done
			return
		}

		// Older builds could write page edits without replacing timestamp-free metadata.
		const [splitPages, fileRows] = await Promise.all([pages.getAll(), files.getAll()])
		const splitFiles = groupFilesByPage(fileRows)
		const recovered = new Map<string, ZoltraakPage>()
		for (const page of legacy.pages) {
			recovered.set(page.id, {
				...page,
				updatedAt: page.updatedAt ?? legacy.updatedAt ?? 0,
				files: { ...splitFiles.get(page.id), ...page.files },
			})
		}
		// Map keeps the original order. Split-only pages append in IndexedDB key order.
		for (const split of splitPages) {
			const embedded = recovered.get(split.id)
			const updatedAt = split.updatedAt ?? 0
			if (embedded && embedded.updatedAt > updatedAt) continue
			recovered.set(split.id, { ...split, updatedAt, files: { ...embedded?.files, ...splitFiles.get(split.id) } })
		}
		const document = normalizeDocument({ ...legacy, updatedAt: legacy.updatedAt ?? 0, pages: [...recovered.values()] })
		if (!recovered.has(document.currentPageId)) document.currentPageId = document.pages[0].id
		for (const page of document.pages) document.updatedAt = Math.max(document.updatedAt, page.updatedAt)

		for (const { page, file } of findImageRepairs(document.pages)) {
			page.files[file.id] = file
		}
		for (const page of document.pages) {
			const { files: pageFiles, ...pageData } = page
			await pages.put(pageData, page.id)
			for (const [id, file] of Object.entries(pageFiles)) {
				if (file !== splitFiles.get(page.id)?.[id]) await files.put({ pageId: page.id, file }, [page.id, id])
			}
		}
		const { pages: migratedPages, ...metadata } = document
		await documents.put({ ...metadata, pageIds: migratedPages.map((page) => page.id) }, DOCUMENT_KEY)
		await tx.done
		return document
	} catch (error) {
		try { tx.abort() } catch { /* It may already have aborted. */ }
		await tx.done.catch(() => {})
		throw error
	}
}

// Compare the actual scene revision rather than a wall-clock timestamp.
export function getSceneRevision(elements: readonly ExcalidrawElement[]) {
	return JSON.stringify(elements.map(element => [element.id, element.version, element.versionNonce, element.isDeleted]))
}
function sameScene(left: readonly ExcalidrawElement[], right: readonly ExcalidrawElement[]) {
	return left.length === right.length && left.every((element, index) =>
		element.id === right[index].id && element.version === right[index].version &&
		element.versionNonce === right[index].versionNonce && element.isDeleted === right[index].isDeleted)
}

export async function saveDocument(document: ZoltraakDocument, previous?: ZoltraakDocument) {
	const db = await getDb()
	const transaction = db.transaction(['documents', 'pages', 'files'], 'readwrite')
	try {
		const previousPages = new Map(previous?.pages.map((page) => [page.id, page]))
		const documents = transaction.objectStore('documents')
		const pages = transaction.objectStore('pages')
		const files = transaction.objectStore('files')
		const stored = await documents.get(DOCUMENT_KEY)
		const updatesMetadata = !stored || document.updatedAt >= (stored.updatedAt ?? 0)
		const previousIds = new Set(previousPages.keys())
		const incomingIds = new Set(document.pages.map((page) => page.id))
		const storedIds = new Set(stored && 'pageIds' in stored ? stored.pageIds : [])
		const persistedPageIds = new Set(await pages.getAllKeys())
		// Omission by a stale tab is not deletion. Only remove pages that the
		// writer explicitly removed from its own prior snapshot.
		if (updatesMetadata) {
			for (const id of previousIds) {
				if (incomingIds.has(id)) continue
				storedIds.delete(id)
				persistedPageIds.delete(id)
				await pages.delete(id)
				for (const key of await files.index('byPage').getAllKeys(id)) await files.delete(key)
			}
		}
		for (const id of incomingIds) {
			if (!stored || !previousIds.has(id) || persistedPageIds.has(id)) storedIds.add(id)
		}
		const conflicts: string[] = []
		const conflictPageIds: string[] = []
		let skippedStaleScene = false
		for (const page of document.pages) {
			const oldPage = previousPages.get(page.id)
			// The previous in-memory document is not proof a row was committed.
			// This matters on the very first save and when a different tab removed
			// a page before this tab saved a newer manifest.
			if (!storedIds.has(page.id) || (page === oldPage && persistedPageIds.has(page.id))) continue
			const storedPage = await pages.get(page.id)
			// A recovery placeholder must never overwrite a real page restored by another tab.
			if (storedPage && page.recoveredMissingPage && !storedPage.recoveredMissingPage) { skippedStaleScene = true; continue }
			// A viewport-only write can become stale even if the sender's scene
			// object was mutated in place. Never replace committed geometry with it.
			if (storedPage && oldPage && oldPage.sceneRevision !== undefined &&
				getSceneRevision(page.elements) === oldPage.sceneRevision &&
				getSceneRevision(storedPage.elements) !== oldPage.sceneRevision) {
				skippedStaleScene = true
				continue
			}
			const sameBase = storedPage && oldPage && (storedPage.revision && oldPage.revision
				? storedPage.revision === oldPage.revision : storedPage.updatedAt === oldPage.updatedAt)
			if (storedPage && oldPage && !sameBase &&
				(oldPage.sceneRevision !== undefined ? getSceneRevision(storedPage.elements) !== oldPage.sceneRevision : !sameScene(storedPage.elements, oldPage.elements)) &&
				!sameScene(storedPage.elements, page.elements)) {
				// Another writer changed the scene since our last durable snapshot.
				// A mere viewport change must not replace that scene. For actual
				// divergent edits, retain both complete drawings instead of silently
				// choosing a winner by timestamp. Do not overwrite either original.
				if (oldPage.sceneRevision !== undefined ? getSceneRevision(page.elements) === oldPage.sceneRevision : sameScene(page.elements, oldPage.elements)) { skippedStaleScene = true; continue }
				const id = createId()
				const { files: conflictFiles, ...conflictPage } = page
				const name = page.name + ' (conflict copy)'
				await pages.put({ ...conflictPage, id, name, sceneRevision: getSceneRevision(page.elements) }, id)
				for (const [fileId, file] of Object.entries(conflictFiles)) await files.put({ pageId: id, file }, [id, fileId])
				storedIds.add(id)
				conflicts.push(name)
				conflictPageIds.push(id)
				continue
			}
			// A newer viewport timestamp alone cannot suppress an actual edit
			// based on the same scene. Conflicting scenes were handled above.
			if (storedPage && storedPage.updatedAt > page.updatedAt &&
				(!oldPage || sameScene(page.elements, oldPage.elements))) { skippedStaleScene = true; continue }
			const { files: pageFiles, ...pageData } = page
			await pages.put({ ...pageData, sceneRevision: getSceneRevision(page.elements), updatedAt: Math.max(page.updatedAt, storedPage?.updatedAt ?? 0) }, page.id)
			for (const [id, file] of Object.entries(pageFiles)) {
				if (!storedPage || file !== oldPage?.files[id] || await files.getKey([page.id, id]) === undefined) {
					await files.put({ pageId: page.id, file }, [page.id, id])
				}
			}
			for (const id of Object.keys(oldPage?.files ?? {})) {
				if (!pageFiles[id]) await files.delete([page.id, id])
			}
		}
		// Keep independently created pages and conflict copies even when a
		// save arrives late. Metadata and page/file changes commit atomically.
		if (storedIds.size) {
			const metadata = updatesMetadata || !stored || 'pages' in stored ? document : stored
			const { pages: _pages, pageIds: _pageIds, ...rest } = metadata as ZoltraakDocument & Partial<StoredDocument>
			const currentPageId = storedIds.has(rest.currentPageId) ? rest.currentPageId : [...storedIds][0]
			await documents.put({ ...rest, currentPageId, pageIds: [...storedIds] }, DOCUMENT_KEY)
		}
		await transaction.done
		return { conflicts, conflictPageIds, skippedStaleScene }
	} catch (error) {
		try { transaction.abort() } catch { /* It may already have aborted. */ }
		await transaction.done.catch(() => {})
		throw error
	}
}

function findImageRepairs(pages: ZoltraakPage[]) {
	const repairs: { page: ZoltraakPage; file: BinaryFiles[string] }[] = []
	if (pages.length < 2) return repairs
	const missing = new Map<string, ZoltraakPage[]>()
	for (const page of pages) {
		for (const id of referencedFileIds(page.elements, false)) {
			if (page.files[id]) continue
			const targets = missing.get(id)
			if (targets) targets.push(page)
			else missing.set(id, [page])
		}
	}
	for (const [id, targets] of missing) {
		const source = unambiguousFile(pages, id)
		if (source) {
			for (const page of targets) repairs.push({ page, file: source })
		}
	}
	return repairs
}

async function repairStoredImages(db: IDBPDatabase<ZoltraakDb>): Promise<ZoltraakDocument> {
	const tx = db.transaction(['documents', 'pages', 'files'], 'readwrite')
	let readableBoard: ZoltraakDocument | undefined
	try {
		const stored = await tx.objectStore('documents').get(DOCUMENT_KEY)
		if (!stored || 'pages' in stored) {
			await tx.done
			return loadDocument()
		}
		// Another tab may have changed the references or the available bytes since the first read.
		const document = await readSplitBoard(tx, stored)
		const repairs = findImageRepairs(document.pages)
		if (repairs.length) readableBoard = document
		for (const { page, file } of repairs) {
			await tx.objectStore('files').add({ pageId: page.id, file }, [page.id, file.id])
		}
		await tx.done
		for (const { page, file } of repairs) page.files[file.id] = file
		return document
	} catch (error) {
		try { tx.abort() } catch { /* It may already have aborted. */ }
		await tx.done.catch(() => {})
		if (!readableBoard) throw error
		// A failed repair must still allow the latest readable board to open.
		console.warn('Could not restore missing image files', error)
		return readableBoard
	}
}
