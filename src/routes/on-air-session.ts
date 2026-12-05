/**
 * What played on air this session, from this browser's local play history
 * (`player:track_play` and `player:track_end` capture events, linked by `play_id`).
 *
 * Going live starts or keeps a track that is already playing, so its play event comes before
 * the session (the broadcast row's created_at): the last play before it counts too when it
 * hadn't ended by then. Plays that failed (ended with a playback error) never reached the air
 * and don't count. Plays while listening to someone else's broadcast don't either.
 */
import type {CaptureEvent} from '#lib/types.js'

const playId = (e: CaptureEvent) => e.properties?.play_id as string | undefined

/** Play events on air since `session`, newest first; the same track can appear more than once. */
export function sessionPlays(events: CaptureEvent[], session: string): CaptureEvent[] {
	const since = Date.parse(session)
	const ends = new Map<string, CaptureEvent>()
	for (const e of events) {
		const id = playId(e)
		if (e.event === 'player:track_end' && id) ends.set(id, e)
	}
	const plays = events
		.filter((e) => e.event === 'player:track_play' && !e.properties?.broadcast)
		.toSorted((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
	const onAir = plays.filter((p) => Date.parse(p.created_at) >= since)
	const before = plays.find((p) => Date.parse(p.created_at) < since)
	const beforeEnd = before && ends.get(playId(before) ?? '')
	if (before && (!beforeEnd || Date.parse(beforeEnd.created_at) >= since)) onAir.push(before)
	return onAir.filter((p) => ends.get(playId(p) ?? '')?.properties?.end_reason !== 'youtube_error')
}
