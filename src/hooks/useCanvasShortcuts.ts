import React from 'react'
import { CaptureUpdateAction, convertToExcalidrawElements } from '@excalidraw/excalidraw'
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import { defaultImages, getDefaultImageFileId } from '../lib/defaultImages'
import { hasDefaultImageName } from '../lib/defaultImageLabels'
import { DEFAULT_ARROWHEAD, SHAPE_ROUGHNESS } from '../lib/excalidrawScene'
import { createZoomToggle } from '../lib/zoomToggle'

type UseCanvasShortcutsOptions = {
	api: ExcalidrawImperativeAPI | null
	pageId: string | undefined
	onOpenPageSwitcher: () => void
}

const imageShortcuts = Object.fromEntries(defaultImages
	.filter((image) => image.shortcut)
	.map((image) => [image.shortcut!, image.id]))

function isTextInputTarget(target: EventTarget | null) {
	if (!(target instanceof HTMLElement)) return false

	return (
		target.isContentEditable ||
		target instanceof HTMLInputElement ||
		target instanceof HTMLTextAreaElement ||
		target instanceof HTMLSelectElement
	)
}

export function useCanvasShortcuts({ api, pageId, onOpenPageSwitcher }: UseCanvasShortcutsOptions) {
	React.useEffect(() => {
		if (!api) return
		const zoom = createZoomToggle(api)
		const handleCanvasShortcut = (event: KeyboardEvent) => {
			if (isTextInputTarget(event.target) || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
			const imageId = imageShortcuts[event.key]
			if (!imageId && event.key !== 'z') return

			const appState = api.getAppState()
			if ((imageId && appState.viewModeEnabled) || appState.newElement || appState.selectionElement || appState.editingTextElement || appState.openDialog) return

			event.preventDefault()
			event.stopImmediatePropagation()
			if (event.repeat) return
			if (event.key === 'z') {
				zoom.toggle()
				return
			}

			const image = defaultImages.find((image) => image.id === imageId)!
			const fileId = getDefaultImageFileId(image)
			const [element] = convertToExcalidrawElements([{
				type: 'image',
				x: 0,
				y: 0,
				width: 0,
				height: 0,
				fileId: fileId as any,
				status: 'saved',
				customData: {
					defaultImageId: image.id,
					...(hasDefaultImageName(image.id) ? { needsDefaultLabel: true } : {}),
				},
			}])

			// Use the native image placement flow. setActiveTool('image') opens a file picker.
			api.updateScene({
				elements: [
					...api.getSceneElementsIncludingDeleted().filter((element) => element.id !== appState.pendingImageElementId),
					element,
				],
				appState: {
					activeTool: { type: 'image', customType: null, locked: false, lastActiveTool: null },
					pendingImageElementId: element.id,
					selectedElementIds: {},
					selectedGroupIds: {},
					editingGroupId: null,
					multiElement: null,
				},
				captureUpdate: CaptureUpdateAction.EVENTUALLY,
			})
			const now = Date.now()
			api.addFiles([{
				id: fileId as any,
				dataURL: image.dataUrl as any,
				mimeType: image.mimeType,
				created: now,
				lastRetrieved: now,
			}])
			api.setCursor('crosshair')
		}

		window.addEventListener('keydown', handleCanvasShortcut, { capture: true })
		return () => {
			window.removeEventListener('keydown', handleCanvasShortcut, { capture: true })
			zoom.dispose()
		}
	}, [api, pageId])

	React.useEffect(() => {
		function handleKeyDown(event: KeyboardEvent) {
			if (isTextInputTarget(event.target) || event.metaKey || event.ctrlKey || event.altKey) return

			if (event.key === 'r') {
				event.preventDefault()
				api?.updateScene({
					appState: {
						currentItemRoughness: SHAPE_ROUGHNESS,
						currentItemRoundness: 'round',
					},
				})
				api?.setActiveTool({ type: 'rectangle' })
				return
			}

			if (event.key === 'a') {
				event.preventDefault()
				api?.updateScene({
					appState: {
						currentItemEndArrowhead: DEFAULT_ARROWHEAD,
						currentItemRoughness: SHAPE_ROUGHNESS,
					},
				})
				api?.setActiveTool({ type: 'arrow' })
			}
		}

		window.addEventListener('keydown', handleKeyDown)

		return () => window.removeEventListener('keydown', handleKeyDown)
	}, [api])

	React.useEffect(() => {
		function handlePageSwitcherShortcut(event: KeyboardEvent) {
			if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
				event.preventDefault()
				event.stopImmediatePropagation()
				onOpenPageSwitcher()
			}
		}

		window.addEventListener('keydown', handlePageSwitcherShortcut, { capture: true })

		return () => window.removeEventListener('keydown', handlePageSwitcherShortcut, { capture: true })
	}, [onOpenPageSwitcher])
}
