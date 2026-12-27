import { CaptureUpdateAction, getCommonBounds } from '@excalidraw/excalidraw'
import type { AppState, ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types'

const FIT_MARGIN = 32
const DURATION_MS = 180

type View = { scrollX: number; scrollY: number; zoom: number }

function centerElements(state: AppState, elements: readonly ExcalidrawElement[], mode: 'fit' | 'actual'): View {
	const [left, top, right, bottom] = getCommonBounds(elements)
	const width = right - left
	const height = bottom - top
	let zoom = 1
	// Give up padding before shrinking a drawing that already fits at 100%.
	if (mode === 'fit' && (width > state.width || height > state.height)) {
		const scale = Math.min(
			(state.width - 2 * FIT_MARGIN) / Math.max(width, 1),
			(state.height - 2 * FIT_MARGIN) / Math.max(height, 1),
		)
		zoom = Math.max(0.1, Math.floor(scale * 100) / 100)
	}
	return {
		scrollX: state.width / (2 * zoom) - (left + right) / 2,
		scrollY: state.height / (2 * zoom) - (top + bottom) / 2,
		zoom,
	}
}

function actualSize(state: AppState, view: View): View {
	const offset = 1 - 1 / view.zoom
	return {
		scrollX: view.scrollX + state.width / 2 * offset,
		scrollY: view.scrollY + state.height / 2 * offset,
		zoom: 1,
	}
}

function interpolate(from: View, to: View, progress: number): View {
	const t = 1 - (1 - progress) ** 3
	const zoom = (1 - t) * from.zoom + t * to.zoom
	// Interpolate screen offsets so a stationary focal point stays still.
	return {
		scrollX: ((1 - t) * from.scrollX * from.zoom + t * to.scrollX * to.zoom) / zoom,
		scrollY: ((1 - t) * from.scrollY * from.zoom + t * to.scrollY * to.zoom) / zoom,
		zoom,
	}
}

export function createZoomToggle(api: ExcalidrawImperativeAPI) {
	// Small drawings have two distinct views at the same zoom.
	let fitted = false
	let previousView: View | undefined
	let target: View | undefined
	let expected: View | undefined
	let frame = 0

	const unsubscribe = api.onScrollChange((scrollX, scrollY, zoom) => {
		if (expected?.scrollX === scrollX && expected.scrollY === scrollY && expected.zoom === zoom.value) return
		// A manual pan or zoom takes priority, even during a transition.
		cancelAnimationFrame(frame)
		target = undefined
		previousView = undefined
		expected = undefined
	})

	function animate(from: View, to: View) {
		cancelAnimationFrame(frame)
		if (from.scrollX === to.scrollX && from.scrollY === to.scrollY && from.zoom === to.zoom) {
			target = undefined
			return
		}
		target = to
		const start = performance.now()
		function step(now: number) {
			const progress = Math.min(1, Math.max(0, now - start) / DURATION_MS)
			expected = progress === 1 ? to : interpolate(from, to, progress)
			if (progress === 1) target = undefined
			else frame = requestAnimationFrame(step)
			api.updateScene({
				appState: {
					scrollX: expected.scrollX,
					scrollY: expected.scrollY,
					zoom: { value: expected.zoom as AppState['zoom']['value'] },
					userToFollow: null,
				},
				captureUpdate: CaptureUpdateAction.EVENTUALLY,
			})
		}
		if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) step(start + DURATION_MS)
		else frame = requestAnimationFrame(step)
	}

	function toggle() {
		const state = api.getAppState()
		const current = { scrollX: state.scrollX, scrollY: state.scrollY, zoom: state.zoom.value }
		// A second press can reverse an unfinished transition.
		const view = target ?? current
		const elements = api.getSceneElements().filter(element => element.id !== state.pendingImageElementId)
		if (!fitted && view.zoom === 1 && elements.length) {
			previousView = view
			fitted = true
			animate(current, centerElements(state, elements, 'fit'))
			return
		}

		const selected = elements.filter(element => state.selectedElementIds[element.id])
		let destination = actualSize(state, view)
		if (selected.length) destination = centerElements(state, selected, 'actual')
		else if (elements.length && previousView) destination = previousView
		fitted = false
		previousView = undefined
		animate(current, destination)
	}

	return {
		toggle,
		dispose() {
			cancelAnimationFrame(frame)
			unsubscribe()
		},
	}
}
