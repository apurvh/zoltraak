import React from 'react'
import CodeMirror from '@uiw/react-codemirror'
import { vim, Vim } from '@replit/codemirror-vim'
import { EditorView } from '@codemirror/view'
import { renderMermaidToSvg, svgToDataUrl } from '../lib/mermaid'
import { enableFlashEffect, vimFlashExtension } from '../lib/vimFlash'
import { XIcon } from './icons'

export type MermaidSubmitResult = {
	source: string
	dataUrl: string
	width: number
	height: number
	elementId: string | null
}

type MermaidEditorProps = {
	editingElementId: string | null
	initialSource: string
	isOpen: boolean
	theme: 'light' | 'dark'
	onClose: () => void
	onSubmit: (result: MermaidSubmitResult) => void
}

const DEFAULT_SOURCE = `sequenceDiagram
    actor User
    participant Frontend
    participant Backend
    participant Database

    User->>Frontend: Open app
    Frontend->>Backend: Request data
    Backend->>Database: Query data
    Database-->>Backend: Return data
    Backend-->>Frontend: Send response
    Frontend-->>User: Show result`

export function MermaidEditor({
	editingElementId,
	initialSource,
	isOpen,
	theme,
	onClose,
	onSubmit,
}: MermaidEditorProps) {
	const [source, setSource] = React.useState('')
	const [previewSvg, setPreviewSvg] = React.useState('')
	const [error, setError] = React.useState('')
	const [isRendering, setIsRendering] = React.useState(false)
	const debounceRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)
	const renderGeneration = React.useRef(0)
	const latestSource = React.useRef('')
	const [renderedSource, setRenderedSource] = React.useState<string | null>(null)
	const validPreview = React.useRef<{ source: string; svg: string; width: number; height: number } | null>(null)

	React.useEffect(() => {
		if (!isOpen) return

		const startSource = initialSource || DEFAULT_SOURCE
		latestSource.current = startSource
		validPreview.current = null
		setRenderedSource(null)
		setSource(startSource)
		setError('')
		setPreviewSvg('')
		setIsRendering(false)

		// Render the initial source immediately
		renderPreview(startSource)

		Vim.defineAction('activateFlash', (cm: any) => {
			const view = cm.cm6
			if (view) {
				view.dispatch({ effects: enableFlashEffect.of() })
			}
		})
		// @ts-expect-error type definitions require 5 arguments
		Vim.mapCommand('s', 'action', 'activateFlash', {})

		return () => {
			if (debounceRef.current) clearTimeout(debounceRef.current)
			renderGeneration.current++
			Vim.unmap('s', 'normal')
		}
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [isOpen])

	async function renderPreview(text: string) {
		const generation = ++renderGeneration.current
		validPreview.current = null
		setRenderedSource(null)
		if (!text.trim()) {
			setPreviewSvg('')
			setError('')
			setIsRendering(false)
			return
		}

		setIsRendering(true)

		try {
			const result = await renderMermaidToSvg(text)
			if (generation !== renderGeneration.current || text !== latestSource.current) return
			validPreview.current = { source: text, ...result }
			setRenderedSource(text)
			setPreviewSvg(result.svg)
			setError('')
		} catch (err) {
			if (generation === renderGeneration.current) setError(err instanceof Error ? err.message : 'Invalid Mermaid syntax')
		} finally {
			if (generation === renderGeneration.current) setIsRendering(false)
		}
	}

	function handleSourceChange(value: string) {
		latestSource.current = value
		renderGeneration.current++
		validPreview.current = null
		setRenderedSource(null)
		setIsRendering(!!value.trim())
		setSource(value)

		if (debounceRef.current) clearTimeout(debounceRef.current)
		debounceRef.current = setTimeout(() => renderPreview(value), 500)
	}

	function handleSubmit() {
		const preview = validPreview.current
		if (!preview || preview.source !== latestSource.current) return

		onSubmit({
			source: preview.source,
			dataUrl: svgToDataUrl(preview.svg),
			width: preview.width,
			height: preview.height,
			elementId: editingElementId,
		})
	}

	function handleKeyDown(event: React.KeyboardEvent) {

		if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
			event.preventDefault()
			handleSubmit()
		}
	}

	if (!isOpen) return null

	const isEditing = editingElementId !== null
	const canSubmit = !!previewSvg && renderedSource === source && !error && !isRendering

	return (
		<div className="mermaid-editor-backdrop">
			<div
				aria-label="Mermaid editor"
				aria-modal="true"
				className={`mermaid-editor mermaid-editor--${theme}`}
				onKeyDown={handleKeyDown}
				onMouseDown={(event) => event.stopPropagation()}
				role="dialog"
			>
				<div className="mermaid-editor__header">
					<div className="mermaid-editor__header-text">
						<h2 className="mermaid-editor__title">
							{isEditing ? 'Edit Mermaid Diagram' : 'Insert Mermaid Diagram'}
						</h2>
						<p className="mermaid-editor__subtitle">
							Write Mermaid syntax and preview the diagram. Double-click to edit later.
						</p>
					</div>
					<div className="mermaid-editor__header-actions">
						<button
							aria-label="Close"
							className="mermaid-editor__close"
							onClick={onClose}
							type="button"
						>
							<XIcon />
						</button>
						<button
							className="mermaid-editor__submit"
							disabled={!canSubmit}
							onClick={handleSubmit}
							type="button"
						>
							{isEditing ? 'Update' : 'Insert'} →
						</button>
					</div>
				</div>

				<div className="mermaid-editor__body">
					<div className="mermaid-editor__panel">
						<CodeMirror
							autoFocus
							className="mermaid-editor__codemirror"
							extensions={[vim(), EditorView.lineWrapping, vimFlashExtension()]}
							onChange={handleSourceChange}
							theme={theme}
							value={source}
						/>
					</div>

					<div className="mermaid-editor__panel">
						<div className="mermaid-editor__preview">
							{error ? (
								<div className="mermaid-editor__error">{error}</div>
							) : previewSvg ? (
								<div
									className="mermaid-editor__preview-svg"
									dangerouslySetInnerHTML={{ __html: previewSvg }}
								/>
							) : (
								<div className="mermaid-editor__placeholder">
									{isRendering ? 'Rendering…' : 'Preview will appear here'}
								</div>
							)}
						</div>
					</div>
				</div>
			</div>
		</div>
	)
}
