/** Turns `player:track_play` capture events into rows for the /history plays list. */
import {parseUrl} from 'media-now'
import {isDbId} from '#lib/utils.js'
import type {CaptureEvent} from '#lib/collections/capture-events.js'
import type {Track} from '#lib/types.js'

const WHITESPACE_RE = /\s+/
const SIGIL_RE = /^[#@]/

export type HistoryPlay = {
	/** The capture event id: unique per play, unlike the track id */
	id: string
	created_at: string
	track: Track
	start_reason?: string
	shuffle: boolean
}

/** A Track made from what the play event recorded, for tracks that aren't loaded. */
export function playToTrack(play: CaptureEvent): Track {
	const p = play.properties ?? {}
	const url = (p.url as string) ?? ''
	const parsed = url ? parseUrl(url) : null
	return {
		id: p.track_id as string,
		title: p.title as string,
		url,
		slug: p.channel_slug as string,
		provider: parsed?.provider ?? null,
		media_id: parsed?.id ?? null,
		description: null,
		created_at: play.created_at,
		updated_at: play.created_at,
		discogs_url: null,
		duration: null,
		fts: null,
		mentions: null,
		playback_error: null,
		tags: null
	} as unknown as Track
}

/** Prefer the loaded track (artwork, tags, duration); fall back to the event's own fields. */
export function toHistoryPlays(
	plays: CaptureEvent[],
	getTrack: (id: string) => Track | undefined
): HistoryPlay[] {
	const rows: HistoryPlay[] = []
	for (const play of plays) {
		const p = play.properties ?? {}
		const trackId = p.track_id as string | undefined
		if (!trackId) continue
		rows.push({
			id: play.id,
			created_at: play.created_at,
			track: getTrack(trackId) ?? playToTrack(play),
			start_reason: p.start_reason as string | undefined,
			shuffle: Boolean(p.shuffle)
		})
	}
	return rows
}

/** Case-insensitive match on title, channel slug and tags. Every word must match. */
export function matchesSearch(track: Track, query: string): boolean {
	const words = query.trim().toLowerCase().split(WHITESPACE_RE).filter(Boolean)
	if (!words.length) return true
	const haystack = [track.title, track.slug, ...(track.tags ?? [])]
		.filter(Boolean)
		.join(' ')
		.toLowerCase()
	return words.every((word) => haystack.includes(word.replace(SIGIL_RE, '')))
}

/** Track ids to load into a deck: newest first, each once, only saved tracks. */
export function playlistIds(plays: HistoryPlay[]): string[] {
	const ids = new Set<string>()
	for (const play of plays) if (isDbId(play.track.id)) ids.add(play.track.id)
	return [...ids]
}

/** Group rows by local calendar day, keeping their order. */
export function groupByDay<T extends {created_at: string}>(
	items: T[]
): {key: string; items: T[]}[] {
	const days: {key: string; items: T[]}[] = []
	let day: {key: string; items: T[]} | undefined
	for (const item of items) {
		const key = new Date(item.created_at).toDateString()
		if (day?.key !== key) {
			day = {key, items: []}
			days.push(day)
		}
		day.items.push(item)
	}
	return days
}
