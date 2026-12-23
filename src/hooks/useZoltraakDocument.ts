import React from 'react'
import type { BinaryFiles } from '@excalidraw/excalidraw/types'
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types'
import {
	createDefaultDocument,
	getCurrentPage,
	getPageFiles,
	loadDocument,
	saveDocument,
	type StoredAppState,
	type ZoltraakDocument,
	withPageScene,
	withUpdatedAt,
} from '../lib/document'
import { SaveQueue } from '../lib/saveQueue'
import { applyDocumentPatch, createDocumentPatch, isDocumentPatch } from '../lib/documentSync'

type SaveFailure = 'retrying' | 'stopped' | null

const DOCUMENT_SYNC_CHANNEL = 'zoltraak-document-sync'
const CURRENT_PAGE_HINT = 'zoltraak-current-page'
const RELOAD_JOURNAL = 'zoltraak-reload-journal'

// IndexedDB commits are asynchronous and can be cancelled by immediate reload.
// Keep a best-effort, same-tab journal only while leaving with unsaved work.
function keepReloadJournal(document: ZoltraakDocument, previous?: ZoltraakDocument) {
	try {
		sessionStorage.setItem(RELOAD_JOURNAL, JSON.stringify({ document, previous }))
		return true
	} catch { return false }
}
function clearReloadJournal() {
	try { sessionStorage.removeItem(RELOAD_JOURNAL) } catch { /* Storage unavailable. */ }
}
async function recoverReloadJournal() {
	let journal: string | null = null
	try { journal = sessionStorage.getItem(RELOAD_JOURNAL) } catch { return false }
	if (!journal) return false
	let pending: { document: ZoltraakDocument; previous?: ZoltraakDocument }
	try { pending = JSON.parse(journal) } catch { clearReloadJournal(); return false }
	if (!pending?.document || !Array.isArray(pending.document.pages) || !pending.document.pages.length) {
		clearReloadJournal()
		return false
	}
	// Do not delete the journal before the transactional save succeeds.
	await saveDocument(pending.document, pending.previous)
	clearReloadJournal()
	return true
}

// Page selection is tiny and can be saved synchronously. An immediate reload
// may interrupt the asynchronous IndexedDB transaction, but must not change
// which already saved drawing opens. Storage restrictions remain non-fatal.
function rememberCurrentPage(id: string) {
	try { sessionStorage.setItem(CURRENT_PAGE_HINT, id) } catch { /* Storage unavailable. */ }
}
function withRememberedPage(document: ZoltraakDocument): ZoltraakDocument {
	try {
		const id = sessionStorage.getItem(CURRENT_PAGE_HINT)
		if (id && document.pages.some(page => page.id === id && !page.recoveredMissingPage)) {
			return { ...document, currentPageId: id }
		}
	} catch { /* Storage unavailable. */ }
	return document
}

function createTabId() {
	return globalThis.crypto?.randomUUID?.() ?? `tab-${Date.now()}-${Math.random().toString(36).slice(2)}`
}

export function useZoltraakDocument(onExternalDocument?: (document: ZoltraakDocument) => void) {
	const [document, setDocument] = React.useState<ZoltraakDocument | null>(null)
	const [loadState, setLoadState] = React.useState<'loading' | 'blocked' | 'failed' | 'temporary' | 'ready'>('loading')
	const [loadAttempt, retryLoad] = React.useReducer((attempt: number) => attempt + 1, 0)
	const temporarySessionRef = React.useRef(false)
	const documentRef = React.useRef<ZoltraakDocument | null>(null)
	const broadcastChannelRef = React.useRef<BroadcastChannel | null>(null)
	const tabIdRef = React.useRef(createTabId())
	const onExternalDocumentRef = React.useRef(onExternalDocument)
	const saveQueueRef = React.useRef<SaveQueue<ZoltraakDocument> | null>(null)
	const retryCountRef = React.useRef<number | null>(null)
	const [saveFailure, setSaveFailure] = React.useState<SaveFailure>(null)
	const [hasConflictCopy, setHasConflictCopy] = React.useState(false)
	const savedDocumentRef = React.useRef<ZoltraakDocument | undefined>(undefined)
	const broadcastDocumentRef = React.useRef<ZoltraakDocument | undefined>(undefined)
	if (!saveQueueRef.current) {
		saveQueueRef.current = new SaveQueue(async (nextDocument) => {
			setDocument(documentRef.current)
			if (temporarySessionRef.current) return
			const broadcastBase = broadcastDocumentRef.current
			const savedBase = savedDocumentRef.current
			const { conflicts, conflictPageIds, skippedStaleScene } = await saveDocument(nextDocument, savedBase)
			if (conflicts.length) {
				setHasConflictCopy(true)
			} else if (!skippedStaleScene) {
				// Publish only a committed snapshot, and never advertise a local
				// conflict copy as if it had overwritten the original shared page.
				broadcastChannelRef.current?.postMessage(createDocumentPatch(nextDocument, savedBase, tabIdRef.current))
				if (broadcastDocumentRef.current === broadcastBase) broadcastDocumentRef.current = nextDocument
			}
			if (skippedStaleScene || conflicts.length) {
				const canonical = await loadDocument()
				if (documentRef.current === nextDocument) {
					// Refresh a stale viewport from the committed drawing. After an
					// actual conflict continue on the preserved copy, not the original.
					const currentPageId = conflictPageIds.at(-1) ?? canonical.currentPageId
					const resolved = { ...canonical, currentPageId }
					documentRef.current = resolved
					savedDocumentRef.current = canonical
					broadcastDocumentRef.current = canonical
					rememberCurrentPage(currentPageId)
					setDocument(resolved)
					onExternalDocumentRef.current?.(resolved)
					clearReloadJournal()
				}
				// If more edits arrived, retain the original base for their conflict
				// check rather than claiming those edits were based on canonical.
			} else {
				savedDocumentRef.current = nextDocument
				if (documentRef.current === nextDocument) clearReloadJournal()
			}
			if (retryCountRef.current !== null) {
				if (documentRef.current === nextDocument) {
					retryCountRef.current = null
					setSaveFailure(null)
				} else if (documentRef.current) {
					// An edit or incoming change may have arrived during this write.
					saveQueueRef.current!.schedule(documentRef.current)
				}
			}
		}, () => {
			// A single failed batched write must not discard the final drawing.
			if (!documentRef.current) return
			const retries = retryCountRef.current ?? 0
			if (retries < 3) {
				retryCountRef.current = retries + 1
				setSaveFailure('retrying')
				saveQueueRef.current!.schedule(documentRef.current, 500 * (retries + 1))
			} else {
				setSaveFailure('stopped')
			}
		})
	}
	const sceneVersionsRef = React.useRef(new Map<string, number>())

	React.useEffect(() => {
		onExternalDocumentRef.current = onExternalDocument
	}, [onExternalDocument])

	const persistDocument = React.useCallback((nextDocument: ZoltraakDocument) => {
		const stampedDocument = withUpdatedAt(nextDocument)
		documentRef.current = stampedDocument
		rememberCurrentPage(stampedDocument.currentPageId)
		setDocument(stampedDocument)
		return saveQueueRef.current!.enqueue(stampedDocument)
	}, [])

	const retrySave = React.useCallback(() => {
		const latest = documentRef.current
		if (!latest) return
		setSaveFailure('retrying')
		retryCountRef.current = 0
		const queue = saveQueueRef.current!
		queue.schedule(latest)
		void queue.flush()
	}, [])

	const resetDocument = React.useCallback(async () => {
		const blankDocument = createDefaultDocument()
		const nextDocument = withUpdatedAt({
			...blankDocument,
			updatedAt: Math.max(blankDocument.updatedAt, documentRef.current?.updatedAt ?? 0),
		})
		documentRef.current = nextDocument
		rememberCurrentPage(nextDocument.currentPageId)
		setDocument(nextDocument)
		sceneVersionsRef.current.clear()
		await saveQueueRef.current!.enqueue(nextDocument)

		return nextDocument
	}, [])

	const updatePageScene = React.useCallback(
		(
			pageId: string,
			elements: readonly ExcalidrawElement[],
			appState: StoredAppState,
			editorFiles: BinaryFiles
		) => {
			const currentDocument = documentRef.current
			if (!currentDocument) return
			const page = getCurrentPage(currentDocument)
			const versions = sceneVersionsRef.current
			const sceneChanged = versions.size !== elements.length || elements.some((element) => versions.get(element.id) !== element.version)
			const stateChanged = Object.keys(appState).some((key) => appState[key as keyof StoredAppState] !== page.appState[key as keyof StoredAppState])
			const files = getPageFiles(elements, editorFiles, page, currentDocument.pages)
			const fileIds = Object.keys(files)
			const filesChanged = fileIds.length !== Object.keys(page.files).length || fileIds.some((id) => files[id] !== page.files[id])
			if (!sceneChanged && !stateChanged && !filesChanged) return
			versions.clear()
			for (const element of elements) versions.set(element.id, element.version)
			const nextDocument = withUpdatedAt(withPageScene(currentDocument, pageId, elements, appState, files))
			documentRef.current = nextDocument
			saveQueueRef.current!.schedule(nextDocument)
		},
		[]
	)

	React.useEffect(() => {
		const flush = () => { void saveQueueRef.current!.flush() }
		const flushOnLeave = (event: Event) => {
			const latest = documentRef.current
			if (!temporarySessionRef.current && latest && latest !== savedDocumentRef.current) {
				const journaled = keepReloadJournal(latest, savedDocumentRef.current)
				// A full/disabled storage area cannot reliably retain an abrupt
				// reload. Ask before leaving rather than silently discard edits.
				if (!journaled && event.type === 'beforeunload') {
					event.preventDefault()
					;(event as BeforeUnloadEvent).returnValue = ''
				}
			}
			flush()
		}
		const onVisibilityChange = () => { if (globalThis.document.visibilityState === 'hidden') flush() }
		// Flush while the page is still alive, before reload, navigation or backgrounding.
		window.addEventListener('pagehide', flushOnLeave)
		window.addEventListener('beforeunload', flushOnLeave)
		globalThis.document.addEventListener('visibilitychange', onVisibilityChange)
		return () => {
			flush()
			window.removeEventListener('pagehide', flushOnLeave)
			window.removeEventListener('beforeunload', flushOnLeave)
			globalThis.document.removeEventListener('visibilitychange', onVisibilityChange)
		}
	}, [])

	React.useEffect(() => {
		let isMounted = true

		async function openBoard() {
			setLoadState('loading')
			try {
				// Browsers without IndexedDB can still draw in this tab.
				const temporary = !globalThis.indexedDB
				let loaded = temporary ? createDefaultDocument() : await loadDocument(() => {
					if (isMounted) setLoadState('blocked')
				})
				if (!isMounted) return
				if (!temporary && await recoverReloadJournal()) loaded = await loadDocument()
				if (!isMounted) return
				loaded = withRememberedPage(loaded)
				temporarySessionRef.current = temporary
				documentRef.current = loaded
				savedDocumentRef.current = loaded
				broadcastDocumentRef.current = loaded
				setDocument(loaded)
				setLoadState(temporary ? 'temporary' : 'ready')
			} catch {
				if (isMounted) setLoadState('failed')
			}
		}
		void openBoard()

		return () => {
			isMounted = false
		}
	}, [loadAttempt])

	React.useEffect(() => {
		if (!('BroadcastChannel' in globalThis)) return

		const channel = new BroadcastChannel(DOCUMENT_SYNC_CHANNEL)
		broadcastChannelRef.current = channel

		channel.onmessage = (event: MessageEvent<unknown>) => {
			if (temporarySessionRef.current || !isDocumentPatch(event.data)) return
			if (event.data.sourceTabId === tabIdRef.current) return
			const current = documentRef.current
			if (!current) return
			// Do not discard a local debounced edit when a remote patch arrives.
			// Queue the local snapshot first; the transactional conflict check
			// preserves it if a different tab has already committed its own edit.
			if (current !== broadcastDocumentRef.current) void saveQueueRef.current!.flush()
			const next = applyDocumentPatch(current, event.data)
			documentRef.current = next
			rememberCurrentPage(next.currentPageId)
			broadcastDocumentRef.current = next
			saveQueueRef.current!.replacePending(next)
			setDocument(next)
			if (getCurrentPage(current) !== getCurrentPage(next)) onExternalDocumentRef.current?.(next)
		}

		return () => {
			if (broadcastChannelRef.current === channel) {
				broadcastChannelRef.current = null
			}
			channel.close()
		}
	}, [])

	return {
		loadState,
		retryLoad,
		document,
		documentRef,
		persistDocument,
		resetDocument,
		updatePageScene,
		saveFailure,
		hasConflictCopy,
		retrySave,
	}
}
