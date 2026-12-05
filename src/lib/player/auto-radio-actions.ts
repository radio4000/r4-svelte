import {appState} from '#lib/app-state.svelte.js'
import {leaveBroadcast, resyncBroadcastDeck} from '#lib/broadcast.js'
import {releaseListeningDeck} from '#lib/broadcast-teardown.js'
import {capture} from '#lib/analytics.js'
import {logger} from '#lib/logger.js'
import {loadChannelTracks, loadTrack} from '#lib/player/channel-tracks.js'
import {tracksCollection} from '#lib/collections/tracks.js'
import {
	scheduleAt,
	toAutoTracks,
	hasAutoRadioCoverage,
	epochFromTracks,
	type AutoTrack
} from '#lib/player/auto-radio.js'
import {findAutoDecksForChannel, findChannelDeck, pickAutoResyncDeck} from '#lib/deck.js'
import {getDeck, clearAutoRadio} from '#lib/decks.js'
import {openDeck} from '#lib/player/open-deck.js'
import {processViewTracks} from '#lib/views.svelte.js'
import {serializeView, viewLabel, normalizeView, type View} from '#lib/views.js'
import type {Deck, Track, ChannelRef} from '#lib/types.js'
import {
	getMediaPlayer,
	loadDeckView,
	playChannel,
	playTrack,
	seekTo,
	setPlaylist,
	togglePlayPause
} from '#lib/player/playback.js'

const log = logger.ns('auto-radio').seal()

// --- Auto-radio ---

export async function joinAutoRadio(deckId: number, tracks: Track[], view?: View) {
	const autoTracks = toAutoTracks(tracks)
	if (!autoTracks.length) return

	capture('player:auto_radio_start', {view: view ? serializeView(view) : undefined})

	// Strip empty fields so callers don't need to guard
	if (view) view = normalizeView(view)

	const rotationStartUnix = epochFromTracks(autoTracks)
	const viewSeed = view ? serializeView(view) : undefined
	const clock: Clock = {tracks: autoTracks, rotationStartUnix, viewSeed}
	const schedule = scheduleAt(autoTracks, rotationStartUnix, Date.now(), viewSeed)
	if (!schedule) return
	const {tracks: shuffled, snap} = schedule

	// Without a deck the playlist below lands nowhere and playTrack queues newest-first.
	if (!getDeck(deckId)) deckId = openDeck().id

	// Pre-set the filtered playlist so playTrack doesn't briefly load all channel tracks
	const label = view ? viewLabel(view) : undefined
	const ids = shuffled.map((t) => t.id)
	if (view) loadDeckView(deckId, view, ids, {title: label})
	else setPlaylist(deckId, ids, {title: label})
	await playTrack(deckId, snap.currentTrack.id, null, 'play_channel')
	if (appState.decks[deckId]) {
		appState.decks[deckId].auto_radio = true
		appState.decks[deckId].auto_radio_drifted = false
		appState.decks[deckId].auto_radio_rotation_start = rotationStartUnix
		appState.decks[deckId].auto_radio_synced_at = Date.now()
		appState.decks[deckId].speed = 1
		if (view) appState.decks[deckId].view = view
	}
	const mediaElement = getMediaPlayer(deckId)
	if (mediaElement && 'playbackRate' in mediaElement) mediaElement.playbackRate = 1

	await landOnClock(deckId, clock, snap.currentTrack.id)
}

/** What a deck's schedule is computed from. */
interface Clock {
	tracks: AutoTrack[]
	rotationStartUnix: number
	viewSeed?: string
}

/** The deck's clock, or null when it isn't on auto-radio or not all its tracks are loaded
 *  (a partial set shuffles differently from everyone else's). */
function deckClock(deck: Deck | undefined): Clock | null {
	if (!deck?.auto_radio || deck.auto_radio_rotation_start == null) return null
	const loaded = deck.playlist_tracks.map((id) => tracksCollection.get(id)).filter(Boolean)
	const tracks = toAutoTracks(loaded as Track[])
	if (!tracks.length || tracks.length !== deck.playlist_tracks.length) return null
	return {
		tracks,
		rotationStartUnix: deck.auto_radio_rotation_start,
		viewSeed: deck.view ? serializeView(deck.view) : undefined
	}
}

function markSynced(deckId: number) {
	const d = getDeck(deckId)
	if (!d) return
	d.auto_radio_drifted = false
	d.auto_radio_synced_at = Date.now()
}

const landingJobs = new Map<number, number>()
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Seek `trackId` to the clock's offset once its media is ready, twice (SoundCloud can drop
 *  the first seek while buffering). Rechecks after every wait: stops when the deck left
 *  auto-radio, another landing started, or another track was picked; when the clock moved
 *  on to the next slot while this one loaded, plays that track instead of seeking the old one. */
async function landOnClock(deckId: number, clock: Clock, trackId: string) {
	const job = (landingJobs.get(deckId) ?? 0) + 1
	landingJobs.set(deckId, job)
	const deadline = performance.now() + 8000
	let seeks = 0
	while (performance.now() < deadline) {
		const deck = getDeck(deckId)
		if (landingJobs.get(deckId) !== job || !deck?.auto_radio || deck.playlist_track !== trackId)
			return
		const schedule = scheduleAt(clock.tracks, clock.rotationStartUnix, Date.now(), clock.viewSeed)
		if (!schedule) return
		const {currentTrack, offsetSeconds} = schedule.snap
		if (currentTrack.id !== trackId) {
			log.log('landing_next_slot', {deckId, from: trackId, to: currentTrack.id})
			trackId = currentTrack.id
			seeks = 0
			await playTrack(deckId, trackId, null, 'auto_next')
			markSynced(deckId)
			continue
		}
		const el = getMediaPlayer(deckId)
		const onTrack = el?.getAttribute('src') === currentTrack.url
		const ready =
			el && onTrack && ((Number.isFinite(el.duration) && el.duration > 0) || el.currentTime > 0)
		if (ready) {
			seekTo(deckId, offsetSeconds)
			if (++seeks === 2) return
		}
		await sleep(seeks ? 350 : 150)
	}
}

export async function resyncAutoRadio(deckId: number) {
	const deck = getDeck(deckId)
	if (!deck?.auto_radio || !deck.view || deck.auto_radio_rotation_start == null) return

	const view = deck.view
	const slug = view.sources[0]?.channels?.[0]
	const rotationStartUnix = deck.auto_radio_rotation_start

	// A channel view refetches the channel; a search or tag view has no channel to
	// refetch, so it follows the tracks it joined with, kept in the deck's queue.
	const tracks = slug
		? processViewTracks(await loadChannelTracks(slug), view)
		: await Promise.all(deck.playlist_tracks.map((id) => tracksCollection.get(id) ?? loadTrack(id)))
	const autoTracks = toAutoTracks(tracks.filter((t): t is Track => Boolean(t)))
	if (!autoTracks.length) return

	const viewSeed = serializeView(view)
	const clock: Clock = {tracks: autoTracks, rotationStartUnix, viewSeed}
	const schedule = scheduleAt(autoTracks, rotationStartUnix, Date.now(), viewSeed)
	if (!schedule) return
	const {tracks: shuffled, snap} = schedule
	const label = viewLabel(view) || undefined

	const ids = shuffled.map((t) => t.id)
	const isSameTrack = deck.playlist_track === snap.currentTrack.id
	if (!isSameTrack) {
		loadDeckView(deckId, view, ids, {title: label, slug})
		await playTrack(deckId, snap.currentTrack.id, null, 'play_channel')
	}

	const d = getDeck(deckId)
	if (d) {
		d.auto_radio = true
		d.auto_radio_drifted = false
		d.auto_radio_rotation_start = rotationStartUnix
		d.auto_radio_synced_at = Date.now()
		if (label) d.playlist_title = label
	}

	await landOnClock(deckId, clock, snap.currentTrack.id)
	if (isSameTrack && !getDeck(deckId)?.is_playing) togglePlayPause(deckId)
}

/** A track ended on an auto-radio deck: play what the clock has on now, at its offset,
 *  instead of the next track in the queue. Every switch takes a second or two the schedule
 *  doesn't count, and ads or buffering take more, so following the queue left a deck one
 *  more gap behind per track. Nothing corrected that until the tab came back into view.
 *  A track that ends before its slot does (its media is shorter than its stored duration)
 *  goes on to the schedule's next track, from the top. Resolves false when the deck isn't
 *  on the clock or its tracks aren't all loaded, so the queue should advance as usual. */
export async function advanceAutoRadio(deckId: number): Promise<boolean> {
	const deck = getDeck(deckId)
	const clock = deckClock(deck)
	if (!deck || !clock) return false
	const schedule = scheduleAt(clock.tracks, clock.rotationStartUnix, Date.now(), clock.viewSeed)
	if (!schedule) return false
	const {currentTrack, nextTrack} = schedule.snap

	if (currentTrack.id === deck.playlist_track) {
		await playTrack(deckId, nextTrack.id, 'track_completed', 'auto_next')
		markSynced(deckId)
		return true
	}
	log.log('advance_to_schedule', {deckId, from: deck.playlist_track, to: currentTrack.id})
	await playTrack(deckId, currentTrack.id, 'track_completed', 'auto_next')
	markSynced(deckId)
	await landOnClock(deckId, clock, currentTrack.id)
	return true
}

/** A deck's track ended. Listeners wait for the broadcaster; a detached listener rejoins it,
 *  or becomes a normal deck when the broadcast is over. Auto-radio follows the clock, any
 *  other deck moves on in its queue. */
export async function trackEnded(deckId: number, next: (deckId: number) => void) {
	const deck = getDeck(deckId)
	if (!deck) return
	if (deck.listening_to_channel_id) {
		if (!deck.listening_detached) return
		if (await resyncBroadcastDeck(deckId).catch(() => false)) return
		log.log('broadcast_over_at_track_end', {deckId})
		releaseListeningDeck(deckId)
	}
	if (deck.auto_radio) {
		const moved = await advanceAutoRadio(deckId).catch((error) => {
			log.warn('advance_auto_radio_failed', (error as Error).message)
			return false
		})
		if (moved) return
	}
	next(deckId)
}

if (typeof document !== 'undefined') {
	const resumeAutoRadio = () => {
		if (document.visibilityState !== 'visible') return
		for (const [id, deck] of Object.entries(appState.decks)) {
			if (deck.auto_radio && deck.auto_radio_drifted) {
				resyncAutoRadio(Number(id)).catch((error) =>
					log.warn('resume_auto_radio_failed', (error as Error).message)
				)
			}
		}
	}
	document.addEventListener('visibilitychange', resumeAutoRadio)
	window.addEventListener('pageshow', resumeAutoRadio)
}

/** Exit auto-radio, keeping the queue and current track playing — the deck
 *  becomes a normal deck so prev/next work again. */
export function leaveAutoRadio(deckId: number) {
	const deck = getDeck(deckId)
	if (!deck?.auto_radio) return
	clearAutoRadio(deck)
	deck.auto_radio_rotation_start = undefined
	deck.auto_radio_synced_at = undefined
	capture('player:auto_radio_leave')
	log.log('leave_auto_radio', {deckId})
}

export async function rejoinAutoRadio(deckId: number) {
	const deck = getDeck(deckId)
	const slug = deck?.playlist_slug
	if (!deck || !slug || deck.auto_radio || deck.listening_to_channel_id) return
	const view =
		deck.view?.sources[0]?.channels?.[0] === slug ? deck.view : {sources: [{channels: [slug]}]}
	const filtered = processViewTracks(await loadChannelTracks(slug), view)
	if (!hasAutoRadioCoverage(filtered)) return
	await joinAutoRadio(deckId, filtered, view)
}

// --- Channel entry points ("tap play") ---

export async function playChannelAuto(channel: ChannelRef) {
	const tracks = await loadChannelTracks(channel.slug)
	if (hasAutoRadioCoverage(tracks)) {
		await toggleChannelAutoRadio(channel.slug, tracks)
	} else {
		await playChannel(appState.active_deck_id, channel)
	}
}

export async function toggleChannelPlay(channel: ChannelRef, trackId?: string) {
	const deck = findChannelDeck(appState.decks, appState.active_deck_id, channel.slug)
	if (deck) {
		// Focus the resolved deck so global controls (spacebar, player surface) follow
		// the deck the user just acted on — avoids a second silent stream of the channel.
		appState.active_deck_id = deck.id
		// Already this channel: resync a drifted auto-radio, else pause/resume.
		if (deck.auto_radio && deck.auto_radio_drifted) await resyncAutoRadio(deck.id)
		else togglePlayPause(deck.id)
		return
	}
	const deckId = appState.active_deck_id
	leaveBroadcast(deckId)
	if (trackId) await playChannel(deckId, channel, trackId)
	else await playChannelAuto(channel)
}

/** Start (or resync a drifted) auto-radio for a channel. Reuses an existing auto-radio deck
 *  for this channel if one exists, else joins fresh on the active deck. */
export async function toggleChannelAutoRadio(slug: string, tracks?: Track[]) {
	const autoDecks = findAutoDecksForChannel(appState.decks, slug)
	const resyncId = pickAutoResyncDeck(appState.decks, appState.active_deck_id, slug, autoDecks)
	if (autoDecks.length && resyncId) {
		await resyncAutoRadio(resyncId)
	} else {
		const slugTracks = tracks ?? (await loadChannelTracks(slug))
		if (!hasAutoRadioCoverage(slugTracks)) return
		await joinAutoRadio(appState.active_deck_id, toAutoTracks(slugTracks), {
			sources: [{channels: [slug]}]
		})
	}
}
