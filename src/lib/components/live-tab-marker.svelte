<script>
	/**
	 * Marks the tab that is broadcasting: a red dot on the favicon and "● " before the title,
	 * so it stands out among many tabs. Only a deck in this window sets broadcasting_channel_id,
	 * so tabs that see the channel live elsewhere stay plain.
	 */
	import {appState} from '#lib/app-state.svelte.js'

	const PREFIX = '● '
	const isLive = $derived(Object.values(appState.decks).some((d) => d.broadcasting_channel_id))

	/** @type {Promise<string> | undefined} */
	let liveIcon

	/** The favicon with a red dot in its top-right corner, ringed in white for any tab bar. */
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
				const r = size * 0.24
				const c = size - r - 2
				ctx.beginPath()
				ctx.arc(c, size - c, r + 4, 0, Math.PI * 2)
				ctx.fillStyle = '#fff'
				ctx.fill()
				ctx.beginPath()
				ctx.arc(c, size - c, r, 0, Math.PI * 2)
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
