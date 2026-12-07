import {expect, it, vi} from 'vitest'

const decks: Record<number, {id: number; playlist_track?: string; [k: string]: unknown}> = {}
let nextDeckId = 1
const appState = {decks, active_deck_id: 1}
const loaded = new Map<string, {id: string}>()
const slowLoads = new Map<string, (track: {id: string}) => void>()
const liveBroadcasts = new Map<string, unknown>()
const stateHandlers: ((msg: unknown) => void)[] = []

const playTrack = vi.fn(async (deckId: number, id: string) => {
	decks[deckId].playlist_track = id
})

vi.mock('#lib/app-state.svelte.js', () => ({
	appState,
	addDeck: () => {
		const id = nextDeckId++
		decks[id] = {id}
		return decks[id]
	},
	removeDeck: (id: number) => delete decks[id]
}))
vi.mock('#lib/player/playback.js', () => ({
	playTrack,
	play: vi.fn(),
	seekTo: vi.fn(),
	getMediaPlayer: () => null,
	// Like the real one: a missing deck is opened anew, under the next id
	playChannel: vi.fn(async (deckId: number, _channel: unknown, id = A) => {
		if (!decks[deckId]) deckId = nextDeckId++
		decks[deckId] ??= {id: deckId}
		decks[deckId].playlist_track = id
	}),
	applyRemoteState: (id: number, state: object) => decks[id] && Object.assign(decks[id], state)
}))
vi.mock('#lib/player/user-initiated-play.js', () => ({
	setUserInitiatedPlay: vi.fn(),
	clearUserInitiatedPlay: vi.fn()
}))
vi.mock('#lib/player/channel-tracks.js', () => ({
	loadChannelTracks: vi.fn(async () => []),
	loadTrack: (id: string) => new Promise((resolve) => slowLoads.set(id, resolve))
}))
vi.mock('#lib/collections/tracks.js', () => ({
	tracksCollection: {get: (id: string) => loaded.get(id), utils: {writeUpsert: vi.fn()}}
}))
vi.mock('#lib/collections/broadcasts.js', () => ({
	broadcastsCollection: {state: liveBroadcasts, utils: {writeDelete: vi.fn()}},
	isBroadcastFresh: () => true,
	BROADCAST_STALE_MS: 60000
}))
vi.mock('#lib/collections/channels.js', () => ({
	channelsCollection: {get: () => undefined, state: new Map()}
}))
vi.mock('#lib/analytics.js', () => ({capture: vi.fn()}))
vi.mock('#lib/watch.svelte.js', () => ({watch: vi.fn()}))
vi.mock('#lib/utils.js', () => ({isDbId: (id: string) => id?.length === 36}))
vi.mock('@radio4000/sdk', () => {
	const query = {
		select: () => query,
		eq: () => query,
		single: () => query,
		insert: () => query,
		delete: () => query,
		throwOnError: async () => ({data: {decks: [], created_at: 'new'}})
	}
	const channel = () => {
		const ch = {
			on: (_type: string, filter: {event?: string}, cb: (msg: unknown) => void) => {
				if (filter?.event === 'state') stateHandlers.push(cb)
				return ch
			},
			subscribe: () => ch,
			send: vi.fn(),
			unsubscribe: vi.fn()
		}
		return ch
	}
	return {sdk: {supabase: {from: () => query, channel}}}
})

const {joinBroadcast, resyncBroadcastDeck, startChannelBroadcast, stopBroadcast} = await import(
	'./broadcast.js'
)

const A = 'aaaaaaaa-0000-0000-0000-000000000000'
const B = 'bbbbbbbb-0000-0000-0000-000000000000'
const flush = () => new Promise((r) => setTimeout(r, 0))

it('a slow track load that finishes last does not replace the newer track', async () => {
	await joinBroadcast(1, 'chan')
	const onState = stateHandlers[0]
	loaded.set(B, {id: B})

	// Track A arrives but isn't loaded yet; B arrives (already loaded) while A is still loading.
	onState({payload: {channel_id: 'chan', seq: 1, decks: [{index: 0, track_id: A}]}})
	await flush()
	onState({payload: {channel_id: 'chan', seq: 2, decks: [{index: 0, track_id: B}]}})
	await flush()
	const deckId = Number(Object.keys(decks)[0])
	expect(decks[deckId].playlist_track).toBe(B)

	// A's load finishes last.
	slowLoads.get(A)?.({id: A})
	await flush()
	await flush()

	expect(decks[deckId].playlist_track).toBe(B)
	expect(playTrack).not.toHaveBeenCalledWith(deckId, A, null, 'broadcast_sync')
})

it('drops state from any session but the one joined, e.g. an old sender back online', async () => {
	await joinBroadcast(1, 'replaced')
	const onState = stateHandlers.at(-1) as (msg: unknown) => void
	loaded.set(A, {id: A})
	loaded.set(B, {id: B})

	onState({
		payload: {channel_id: 'replaced', seq: 10, session: 'new', decks: [{index: 0, track_id: A}]}
	})
	await flush()
	// The old sender comes back online with a later clock-based seq.
	onState({
		payload: {channel_id: 'replaced', seq: 11, session: 'old', decks: [{index: 0, track_id: B}]}
	})
	await flush()

	const deckId = Number(Object.keys(decks).at(-1))
	expect(decks[deckId].playlist_track).toBe(A)
})

it('Sync puts a detached listener back on the live track, and says so when nothing is live', async () => {
	loaded.set(A, {id: A})
	decks[90] = {id: 90, listening_to_channel_id: 'live', listening_detached: true, playlist_track: B}
	// Nothing live: the fetched row has no decks.
	expect(await resyncBroadcastDeck(90)).toBe(false)

	const live = {decks: [{index: 0, track_id: A, is_playing: true}]}
	liveBroadcasts.set('live', live)
	expect(await resyncBroadcastDeck(90)).toBe(true)
	expect(decks[90]).toMatchObject({listening_detached: false, playlist_track: A, is_playing: true})
})

it('goes live in one click on a fresh load, when there is no deck yet', async () => {
	for (const id of Object.keys(decks)) delete decks[Number(id)]
	// As after a reload: the active id points at a deck that isn't there
	appState.active_deck_id = nextDeckId - 1
	const res = await startChannelBroadcast({id: 'c1', slug: 'c1'})
	expect(res).toEqual({ok: true})
	expect(Object.values(decks)).toMatchObject([{playlist_track: A, broadcasting_channel_id: 'c1'}])
	await stopBroadcast('c1')
})
