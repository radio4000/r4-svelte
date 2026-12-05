/**
 * What played on air this session, from this browser's local play history
 * (`player:track_play` and `player:track_end` capture events, linked by `play_id`; plays
 * record their `deck_id`).
 *
 * Every play since the session started (the broadcast row's created_at) counts, except plays
 * that failed before playing anything (ended with a playback error, nothing played) and plays
 * while listening to someone else.
 * Two things the events alone get wrong, so the decks on air settle them:
 * - Going live keeps what each deck is already playing, and those plays were recorded before
 *   the session. Each deck that has played its current track counts it, with its latest play.
 * - A deck loaded cued records a play while it waits, silent. Its current track counts only
 *   once the deck has played it.
 */
import type {CaptureEvent} from '#lib/types.js'

/** A deck on air now: its track, and whether it has played it (playing, or moved past 0:00) */
export interface DeckNow {
	id: number
	trackId?: string
	played: boolean
}

/** Ended by a playback error before playing anything */
const failed = (end?: CaptureEvent) =>
	end?.properties?.end_reason === 'youtube_error' && !((end.properties?.ms_played as number) > 0)
const playId = (e: CaptureEvent) => e.properties?.play_id as string | undefined
const deckOf = (e: CaptureEvent) => e.properties?.deck_id as number | undefined
const trackOf = (e: CaptureEvent) => e.properties?.track_id as string | undefined

/** Play events on air since `session`, newest first; the same track can appear more than once. */
export function sessionPlays(
	events: CaptureEvent[],
	session: string,
	decks: DeckNow[] = []
): CaptureEvent[] {
	const since = Date.parse(session)
	const ends = new Map<string, CaptureEvent>()
	for (const e of events) {
		const id = playId(e)
		if (e.event === 'player:track_end' && id) ends.set(id, e)
	}
	const plays = events
		.filter((e) => e.event === 'player:track_play' && !e.properties?.broadcast)
		.toSorted((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
	// The play each deck is on now: its newest, or for plays recorded before decks were, the
	// newest of its track
	const current = new Map<number, CaptureEvent>()
	for (const deck of decks) {
		if (!deck.trackId) continue
		const latest =
			plays.find((p) => deckOf(p) === deck.id) ??
			plays.find((p) => deckOf(p) == null && trackOf(p) === deck.trackId)
		if (latest && trackOf(latest) === deck.trackId) current.set(deck.id, latest)
	}
	const unplayed = new Set(
		decks.filter((d) => !d.played && current.has(d.id)).map((d) => current.get(d.id))
	)
	const out = plays.filter(
		(p) =>
			Date.parse(p.created_at) >= since && !failed(ends.get(playId(p) ?? '')) && !unplayed.has(p)
	)
	for (const deck of decks) {
		if (!deck.played || !deck.trackId) continue
		const play = current.get(deck.id)
		if (play && out.includes(play)) continue
		out.push(
			play ?? {
				id: `now-${deck.id}`,
				event: 'player:track_play',
				created_at: session,
				properties: {track_id: deck.trackId, deck_id: deck.id}
			}
		)
	}
	return out.toSorted((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
}
