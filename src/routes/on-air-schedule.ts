/**
 * A possible schedule for the broadcast deck: the tracks after the current one, in the order
 * `next()` plays them (the active queue, wrapping at its end), each with when it would start.
 *
 * The queue repeats, as `next()` loops it, until about an hour is filled. Except after a
 * playback error on the queue's last track: then the deck stops, and so does the schedule.
 *
 * Start times add up known durations from the current track's end. A track with no known
 * duration shows none, and every start after it is a lower bound (`earliest`): it can't be
 * sooner, it may be later. A track marked unplayable (`playback_error`, or the duration-0
 * tombstone of the server's YouTube backfill) is still in the queue but errors and is skipped
 * within seconds, so it counts as no time.
 */
import type {Track} from '#lib/types.js'

export interface Slot {
	track: Track
	/** Epoch ms when it would start, or the earliest it could */
	start: number
	/** Some duration before it is unknown: `start` is the earliest */
	earliest: boolean
	/** Seconds; null when unknown */
	duration: number | null
	/** Known not to play: the deck errors and moves on */
	skip: boolean
	/** The deck stops after this one: it fails at the end of the queue */
	last: boolean
}

/** Tracks the deck will skip right away: a saved playback error, or checked and unplayable */
export function isUnplayable(track: Pick<Track, 'duration' | 'playback_error'>): boolean {
	return Boolean(track.playback_error) || track.duration === 0
}

/**
 * @param queue the deck's active queue (`getActiveQueue`)
 * @param currentId the track on air
 * @param getTrack loaded track by id
 * @param startMs when the current track ends: now plus its time left
 * @param startKnown false when the current track's time left is unknown
 */
export function upcomingSchedule(
	queue: string[],
	currentId: string | undefined,
	getTrack: (id: string) => Track | undefined,
	startMs: number,
	{
		startKnown = true,
		horizonMs = 60 * 60 * 1000,
		min = 3,
		max = 20
	}: {startKnown?: boolean; horizonMs?: number; min?: number; max?: number} = {}
): Slot[] {
	const slots: Slot[] = []
	if (!queue.length) return slots
	const at = currentId ? queue.indexOf(currentId) : -1
	let elapsedMs = 0
	let earliest = !startKnown
	// From the track after the current one, looping the queue; at most `max` steps, so a queue
	// of unloaded tracks ends too
	for (let i = 1; i <= max * 2 && slots.length < max; i++) {
		if (slots.length >= min && elapsedMs >= horizonMs) break
		const index = (at + i) % queue.length
		const track = getTrack(queue[index])
		if (!track) {
			earliest = true
			continue
		}
		const skip = isUnplayable(track)
		const duration = !skip && track.duration && track.duration > 0 ? track.duration : null
		const last = skip && index === queue.length - 1
		slots.push({track, start: startMs + elapsedMs, earliest, duration, skip, last})
		if (last) break
		if (duration) elapsedMs += duration * 1000
		else if (!skip) earliest = true
	}
	return slots
}
