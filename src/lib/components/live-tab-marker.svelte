<script>
	/**
	 * Marks the tab that is broadcasting: a small red badge on the favicon and "● " before the title,
	 * so it stands out among many tabs. Only a deck in this window sets broadcasting_channel_id,
	 * so tabs that see the channel live elsewhere stay plain.
	 */
	import {appState} from '#lib/app-state.svelte.js'

	const PREFIX = '● '
	const isLive = $derived(Object.values(appState.decks).some((d) => d.broadcasting_channel_id))

	/** @type {Promise<string> | undefined} */
	let liveIcon

	/** The favicon with a small red dot in its top-right corner. */
	function drawLiveIcon(/** @type {string} */ src) {
		return new Promise((resolve, reject) => {
			const img = new Image()
			img.onload = () => {
				const size = 64
				const canvas = document.createElement('canvas')
				canvas.width = canvas.height = size
				const ctx = canvas.getContext('2d')
				if (!ctx) return reject(new Error('No canvas'))
				ctx.drawImage(img, 0, 0, size, size)
				// A small dot in the corner, ringed in the icon's own background so it stays off the logo.
				const r = size / 8
				const ring = size / 32
				const x = size - r - ring
				const y = r + ring
				const [red, green, blue] = ctx.getImageData(size - 2, 1, 1, 1).data
				ctx.beginPath()
				ctx.arc(x, y, r + ring, 0, Math.PI * 2)
				ctx.fillStyle = `rgb(${red} ${green} ${blue})`
				ctx.fill()
				ctx.beginPath()
				ctx.arc(x, y, r, 0, Math.PI * 2)
				ctx.fillStyle = '#ff2d2d'
				ctx.fill()
				resolve(canvas.toDataURL('image/png'))
			}
			img.onerror = reject
			img.src = src
		})
	}

	$effect(() => {
		if (!isLive) return
		const link = document.querySelector('link[rel="icon"]')
		const original = link?.getAttribute('href')
		let active = true
		if (link && original) {
			liveIcon ??= drawLiveIcon(original)
			liveIcon.then((href) => active && link.setAttribute('href', href)).catch(() => {})
		}

		// Pages set their own <title>, so keep the prefix on through navigation.
		const mark = () => {
			if (!document.title.startsWith(PREFIX)) document.title = PREFIX + document.title
		}
		mark()
		const observer = new MutationObserver(mark)
		observer.observe(document.head, {childList: true, subtree: true, characterData: true})

		return () => {
			active = false
			observer.disconnect()
			if (link && original) link.setAttribute('href', original)
			if (document.title.startsWith(PREFIX)) document.title = document.title.slice(PREFIX.length)
		}
	})
</script>
