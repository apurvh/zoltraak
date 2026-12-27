import { useEffect, useLayoutEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { defaultImages } from '../lib/defaultImages'

const shortcuts = [
	{ label: 'Rectangle', keys: ['R'] },
	{ label: 'Arrow', keys: ['A'] },
	{ label: 'Text', keys: ['Double-click'] },
	{ label: 'Toggle fit and actual size', keys: ['Z'] },
	{ label: 'Duplicate', keys: ['Cmd', 'D'] },
	...['d', 'q', 's'].flatMap(key => {
		const image = defaultImages.find(image => image.shortcut === key)
		return image ? [{ label: image.label, keys: [key.toUpperCase()] }] : []
	}),
]

export function HelpShortcuts() {
	const [content, setContent] = useState<Element | null>(null)

	useEffect(() => {
		// Excalidraw mounts each dialog in a new portal directly under body.
		const syncDialog = () => setContent(document.querySelector('.HelpDialog .Dialog__content'))
		const observer = new MutationObserver(syncDialog)
		observer.observe(document.body, { childList: true })
		syncDialog()
		return () => observer.disconnect()
	}, [])

	useLayoutEffect(() => {
		// The original dialog focuses a link that is now hidden.
		content?.closest<HTMLElement>('.Modal__content')?.focus()
	}, [content])

	if (!content) return null
	return createPortal(
		<div className="help-shortcuts HelpDialog__island-content">
			{shortcuts.map(({ label, keys }) => (
				<div className="HelpDialog__shortcut" key={label}>
					<span>{label}</span>
					<span className="HelpDialog__key-container">
						{keys.map(key => <kbd className="HelpDialog__key" key={key}>{key}</kbd>)}
					</span>
				</div>
			))}
		</div>,
		content
	)
}
