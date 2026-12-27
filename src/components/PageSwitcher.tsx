import React from 'react'
import { type DefaultImage, defaultImages, matchesDefaultImage } from '../lib/defaultImages'
import { getNextPageName, type PageSummary } from '../lib/document'
import { ClockIcon, FileIcon, FilePlusIcon, WandIcon } from './icons'

type PageSwitcherProps = {
	currentPageId: string
	isOpen: boolean
	onClose: () => void
	onCreatePage: (name: string) => void
	onInsertDefaultImage: (image: DefaultImage) => void
	onOpenMermaidToExcalidraw: () => void
	onSwitchPage: (pageId: string) => void
	onRenamePage: (pageId: string, name: string) => string | null
	pages: PageSummary[]
	theme: 'light' | 'dark'
}

type CommandOption = { type: 'command'; id: 'mermaid-to-excalidraw' | 'rename-file'; label: string }

const commandOptions: CommandOption[] = [
	{ type: 'command', id: 'rename-file', label: 'Rename file' },
	{ type: 'command', id: 'mermaid-to-excalidraw', label: 'Insert Mermaid diagram' },
]

function formatLastEdited(timestamp: number) {
	const elapsedMs = Math.max(0, Date.now() - timestamp)
	const elapsedMinutes = Math.floor(elapsedMs / 60_000)

	if (elapsedMinutes < 1) return 'just now'
	if (elapsedMinutes < 60) return `${elapsedMinutes}m ago`

	const elapsedHours = Math.floor(elapsedMinutes / 60)
	if (elapsedHours < 24) return `${elapsedHours}h ago`

	return new Intl.DateTimeFormat(undefined, {
		dateStyle: 'medium',
		timeStyle: 'short',
	}).format(new Date(timestamp))
}

function getFilteredPageOptions(pages: PageSummary[], query: string) {
	const normalizedQuery = query.trim().toLowerCase()
	const sortedPages = [...pages].sort((a, b) => b.updatedAt - a.updatedAt)
	const filteredPages = normalizedQuery
		? sortedPages.filter((page) => page.name.toLowerCase().includes(normalizedQuery))
		: sortedPages
	const filteredCommands = normalizedQuery
		? commandOptions.filter((command) => command.label.toLowerCase().includes(normalizedQuery))
		: commandOptions
	const filteredDefaultImages = defaultImages.filter((image) =>
		matchesDefaultImage(image, normalizedQuery)
	)

	return normalizedQuery
		? [
				...filteredPages.map((page) => ({ type: 'page' as const, page })),
				...filteredDefaultImages.map((image) => ({ type: 'default-image' as const, image })),
				...filteredCommands,
				{ type: 'create' as const, page: null },
			]
		: [
				...filteredPages.map((page) => ({ type: 'page' as const, page })),
				{ type: 'create' as const, page: null },
				...filteredDefaultImages.map((image) => ({ type: 'default-image' as const, image })),
				...commandOptions,
			]
}

// --- Shared option button to reduce duplication across option types ---

type OptionButtonProps = {
	icon: React.ReactNode
	isHighlighted: boolean
	label: string
	keyboardShortcut?: string
	meta?: React.ReactNode
	onClick: () => void
	onMouseMove: () => void
	titleMeta?: React.ReactNode
}

function OptionButton({
	icon,
	isHighlighted,
	label,
	keyboardShortcut,
	meta,
	onClick,
	onMouseMove,
	titleMeta,
}: OptionButtonProps) {
	return (
		<button
			aria-selected={isHighlighted}
			aria-keyshortcuts={keyboardShortcut?.toUpperCase()}
			className="page-switcher__option"
			onClick={onClick}
			onMouseMove={onMouseMove}
			role="option"
			type="button"
		>
			<div className="page-switcher__option-content">
				{icon}
				<span className="page-switcher__option-title">{label}</span>
				{titleMeta}
			</div>
			{meta}
		</button>
	)
}

// --- Main component ---

export function PageSwitcher({
	currentPageId,
	isOpen,
	onClose,
	onCreatePage,
	onInsertDefaultImage,
	onOpenMermaidToExcalidraw,
	onSwitchPage,
	onRenamePage,
	pages,
	theme,
}: PageSwitcherProps) {
	const [query, setQuery] = React.useState('')
	const [renamingPage, setRenamingPage] = React.useState<PageSummary | null>(null)
	const [name, setName] = React.useState('')
	const [renameError, setRenameError] = React.useState<string | null>(null)
	const renameInputRef = React.useRef<HTMLInputElement | null>(null)
	const [highlightedIndex, setHighlightedIndex] = React.useState(0)
	const hasNavigatedOptionsRef = React.useRef(false)
	const inputRef = React.useRef<HTMLInputElement | null>(null)

	React.useEffect(() => {
		if (!isOpen) return

		setQuery('')
		setRenamingPage(null)
		setRenameError(null)
		setHighlightedIndex(0)
		hasNavigatedOptionsRef.current = false
		window.requestAnimationFrame(() => inputRef.current?.focus())
	}, [isOpen])

	React.useEffect(() => {
		if (renamingPage) {
			renameInputRef.current?.focus()
			renameInputRef.current?.select()
		}
	}, [renamingPage])

	const startRename = React.useCallback(() => {
		const page = pages.find((page) => page.id === currentPageId)
		if (!page) return
		setRenamingPage(page)
		setName(page.name)
		setRenameError(null)
	}, [currentPageId, pages])

	const options = getFilteredPageOptions(pages, query)

	React.useEffect(() => {
		setHighlightedIndex((index) => Math.min(index, Math.max(options.length - 1, 0)))
	}, [options.length])

	const createPage = React.useCallback(() => {
		const name = query.trim() || getNextPageName(pages)

		onCreatePage(name)
		onClose()
	}, [onClose, onCreatePage, pages, query])

	const switchToPage = React.useCallback(
		(pageId: string) => {
			onSwitchPage(pageId)
			onClose()
		},
		[onClose, onSwitchPage]
	)

	const openMermaidToExcalidraw = React.useCallback(() => {
		onClose()
		onOpenMermaidToExcalidraw()
	}, [onClose, onOpenMermaidToExcalidraw])

	const insertDefaultImage = React.useCallback(
		(image: DefaultImage) => {
			onClose()
			onInsertDefaultImage(image)
		},
		[onClose, onInsertDefaultImage]
	)

	const selectOption = React.useCallback(
		(index: number) => {
			const option = options[index]
			if (!option) return

			if (option.type === 'create') {
				createPage()
			} else if (option.type === 'command') {
				if (option.id === 'rename-file') startRename()
				else openMermaidToExcalidraw()
			} else if (option.type === 'default-image') {
				insertDefaultImage(option.image)
			} else {
				switchToPage(option.page.id)
			}
		},
		[createPage, insertDefaultImage, openMermaidToExcalidraw, options, startRename, switchToPage]
	)

	if (!isOpen) return null

	const firstCommandIndex = options.findIndex((o) => o.type === 'command')
	const firstImageIndex = options.findIndex((o) => o.type === 'default-image')
	const firstPageIndex = options.findIndex((o) => o.type === 'page')

	const handleMouseMove = (index: number) => {
		hasNavigatedOptionsRef.current = true
		setHighlightedIndex(index)
	}

	return (
		<div className="page-switcher-backdrop" onMouseDown={onClose}>
			<div
				aria-label={renamingPage ? 'Rename file' : 'Page switcher'}
				aria-modal="true"
				className={`page-switcher page-switcher--${theme}`}
				onMouseDown={(event) => event.stopPropagation()}
				onKeyDown={(event) => {
					if (event.key === 'Escape') {
						event.preventDefault()
						event.stopPropagation()
						onClose()
					}
				}}
				role="dialog"
			>
				{renamingPage ? (
					<form onSubmit={(event) => {
						event.preventDefault()
						const error = onRenamePage(renamingPage.id, name)
						setRenameError(error)
						if (!error) onClose()
					}}>
						<div className="page-switcher__heading">Rename file</div>
						<input
							aria-label="File name"
							aria-invalid={!!renameError}
							aria-describedby={renameError ? 'rename-file-error' : undefined}
							className="page-switcher__input"
							onChange={(event) => {
								setName(event.currentTarget.value)
								setRenameError(null)
							}}
							ref={renameInputRef}
							value={name}
						/>
						{renameError && <div className="page-switcher__error" id="rename-file-error" role="alert">{renameError}</div>}
						<div className="page-switcher__actions">
							<button onClick={onClose} type="button">Cancel</button>
							<button type="submit">Rename</button>
						</div>
					</form>
				) : (
				<>
				<input
					aria-label="Search pages"
					className="page-switcher__input"
					onChange={(event) => {
						setQuery(event.currentTarget.value)
						setHighlightedIndex(0)
						hasNavigatedOptionsRef.current = false
					}}
					onKeyDown={(event) => {
						if (event.key === 'Escape') {
							event.preventDefault()
							onClose()
							return
						}

						if (event.key === 'ArrowDown') {
							event.preventDefault()
							hasNavigatedOptionsRef.current = true
							setHighlightedIndex((index) => Math.min(index + 1, options.length - 1))
							return
						}

						if (event.key === 'ArrowUp') {
							event.preventDefault()
							hasNavigatedOptionsRef.current = true
							setHighlightedIndex((index) => Math.max(index - 1, 0))
							return
						}

						if (event.key === 'Enter') {
							event.preventDefault()
							selectOption(hasNavigatedOptionsRef.current ? highlightedIndex : 0)
						}
					}}
					placeholder="Search pages..."
					ref={inputRef}
					value={query}
				/>
				<div aria-label="Pages" className="page-switcher__list" role="listbox">
					{options.map((option, index) => {
						const isHighlighted = index === highlightedIndex
						const showPagesHeading = index === firstPageIndex

						let key: string
						let optionButton: React.ReactNode

						if (option.type === 'command') {
							key = option.id
							optionButton = (
								<OptionButton
									icon={option.id === 'rename-file' ? <FileIcon className="page-switcher__icon" /> : <WandIcon className="page-switcher__icon" />}
									isHighlighted={isHighlighted}
									label={option.label}
									onClick={() => selectOption(index)}
									onMouseMove={() => handleMouseMove(index)}
								/>
							)
						} else if (option.type === 'default-image') {
							key = `default-image-${option.image.id}`
							optionButton = (
								<OptionButton
									icon={
										<img
											alt=""
											className="page-switcher__thumbnail"
											src={option.image.assetUrl}
										/>
									}
									isHighlighted={isHighlighted}
									label={option.image.label}
									keyboardShortcut={option.image.shortcut}
									meta={option.image.shortcut ? (
										<span className="page-switcher__option-meta"><kbd aria-hidden="true">{option.image.shortcut.toUpperCase()}</kbd></span>
									) : undefined}
									onClick={() => insertDefaultImage(option.image)}
									onMouseMove={() => handleMouseMove(index)}
								/>
							)
						} else if (option.type === 'create') {
							key = 'create'
							optionButton = (
								<OptionButton
									icon={<FilePlusIcon className="page-switcher__icon" />}
									isHighlighted={isHighlighted}
									label={query.trim() ? `Create new page "${query.trim()}"` : 'Create new page'}
									onClick={createPage}
									onMouseMove={() => handleMouseMove(index)}
								/>
							)
						} else {
							key = option.page.id
							optionButton = (
								<OptionButton
									icon={<FileIcon className="page-switcher__icon" />}
									isHighlighted={isHighlighted}
									label={option.page.name}
									meta={
										<div className="page-switcher__option-meta">
											<span className="page-switcher__option-edited">
												<ClockIcon className="page-switcher__option-edited-icon" />
												{formatLastEdited(option.page.updatedAt)}
											</span>
										</div>
									}
									onClick={() => switchToPage(option.page.id)}
									onMouseMove={() => handleMouseMove(index)}
									titleMeta={
										option.page.id === currentPageId ? (
											<span className="page-switcher__option-current">Current</span>
										) : undefined
									}
								/>
							)
						}

						return (
							<React.Fragment key={key}>
								{showPagesHeading && <div className="page-switcher__heading">Pages</div>}
								{index === firstImageIndex && <div className="page-switcher__heading">Images</div>}
								{index === firstCommandIndex && <div className="page-switcher__heading">Commands</div>}
								{optionButton}
							</React.Fragment>
						)
					})}
				</div>
				</>
				)}
			</div>
		</div>
	)
}
