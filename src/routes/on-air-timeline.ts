/**
 * The on-air timeline: one lane per deck on air, what played this session before "now" and the
 * possible schedule after it, each track a block as long as it lasts.
 *
 * Past blocks are this session's plays on that deck, each lasting until the deck's next play.
 * The track on now runs from its play to the end of its time left. Upcoming blocks are the
 * deck's schedule (on-air-schedule.ts): an unknown length draws as `UNKNOWN_MS` and is marked,
 * as is every start after it (the earliest it could be); a track that will be skipped takes no
 * time and draws as a mark.
 */
import type {Track} from '#lib/types.js'
import type {Slot} from './on-air-schedule.js'

/** How long a block of unknown length is drawn */
export const UNKNOWN_MS = 3 * 60 * 1000

export interface Block {
	key: string
	track: Track
	/** Where it's drawn */
	start: number
	end: number
	/** When it started, or would start: the time to show */
	at: number
	kind: 'past' | 'now' | 'next'
	/** Its length is unknown: `end` is only drawn */
	unknown?: boolean
	/** Some length before it is unknown: `start` is the earliest */
	earliest?: boolean
	/** Will be skipped: no time on air */
	skip?: boolean
}

export interface Lane {
	deckId: number
	blocks: Block[]
}

export interface DeckOnAir {
	id: number
	/** The track on now */
	track?: Track
	/** Seconds into it, and left of it (NaN when unknown) */
	position: number
	remaining: number
	slots: Slot[]
	/** This deck's plays this session, oldest first */
	plays: {id: string; start: number; track: Track}[]
}

export function buildLane(deck: DeckOnAir, now: number): Lane {
	const blocks: Block[] = []
	const endOfNow = Number.isFinite(deck.remaining) ? now + deck.remaining * 1000 : now
	const plays = deck.plays
	plays.forEach((play, i) => {
		const isNow = i === plays.length - 1 && play.track.id === deck.track?.id
		if (isNow) return
		const end = plays[i + 1]?.start ?? now
		blocks.push({
			key: play.id,
			track: play.track,
			start: play.start,
			end,
			at: play.start,
			kind: 'past'
		})
	})
	if (deck.track) {
		const last = plays.at(-1)
		const start = last && last.track.id === deck.track.id ? last.start : now - deck.position * 1000
		blocks.push({
			key: last && last.track.id === deck.track.id ? last.id : `now-${deck.id}`,
			track: deck.track,
			start,
			end: Math.max(endOfNow, start),
			at: start,
			kind: 'now',
			unknown: !Number.isFinite(deck.remaining)
		})
	}
	deck.slots.forEach((slot, i) => {
		const length = slot.skip ? 0 : slot.duration ? slot.duration * 1000 : UNKNOWN_MS
		blocks.push({
			key: `next-${deck.id}-${i}`,
			track: slot.track,
			start: slot.start,
			end: slot.start + length,
			at: slot.start,
			kind: 'next',
			unknown: !slot.skip && !slot.duration,
			earliest: slot.earliest,
			skip: slot.skip
		})
	})
	// Unknown lengths are drawn: push what follows so blocks never overlap
	let cursor = -Infinity
	for (const block of blocks) {
		if (block.kind !== 'next') {
			cursor = Math.max(cursor, block.end)
			continue
		}
		if (block.start < cursor) {
			const shift = cursor - block.start
			block.start += shift
			block.end += shift
		}
		cursor = block.end
	}
	return {deckId: deck.id, blocks}
}
