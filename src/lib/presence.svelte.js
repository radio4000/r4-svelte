import {sdk} from '@radio4000/sdk'
import {untrack} from 'svelte'
import {logger} from '#lib/logger.js'
import {viewLabel} from '#lib/views.js'

const log = logger.ns('presence').seal()

/** @param {Record<string, unknown[]>} rawState @returns {{ count: number }} */
function parsePresence(rawState) {
	return {count: Object.values(rawState).flat().length}
}

/** @typedef {{mode: 'broadcast' | 'auto-radio' | 'host', uri: string}} PresenceRole */

/**
 * Count a channel's presence per tab. Each presence key is one tab; a tab can hold several
 * roles at once (one deck listening, another on auto-radio) and counts once per role kind.
 * `byUri` indexes auto-radio views only. Entries without `roles` come from older clients
 * that sent a single `mode`/`uri`.
 * @param {Record<string, any[]>} rawState
 */
export function parseChannelPresence(rawState) {
	let broadcast = 0
	let autoRadio = 0
	/** @type {Record<string, number>} */
	const byUri = {}
	const tabs = Object.values(rawState)
	for (const metas of tabs) {
		/** @type {PresenceRole[]} */
		const roles = metas.flatMap((e) => e.roles ?? (e.mode ? [{mode: e.mode, uri: e.uri}] : []))
		if (roles.some((r) => r.mode === 'broadcast')) broadcast++
		const autoUris = roles
			.filter((r) => r.mode === 'auto-radio')
			.map((r) => r.uri)
			.filter((uri, k, all) => all.indexOf(uri) === k)
		if (autoUris.length) autoRadio++
		for (const uri of autoUris) if (uri) byUri[uri] = (byUri[uri] ?? 0) + 1
	}
	return {total: tabs.length, broadcast, autoRadio, byUri}
}

// ─── Reactive state (read in templates) ──────────────────────────────────────

/** @type {{ count: number }} */
export const appPresence = $state({count: 0})

/** @type {Record<string, { total: number, broadcast: number, autoRadio: number, byUri: Record<string, number> }>} */
export const channelPresence = $state({})

// ─── Internal channel map (not reactive — never read in templates) ────────────
// eslint-disable-next-line svelte/prefer-svelte-reactivity
const channelMap = new Map() // slug → ChannelEntry

/** @typedef {{ch: any, watchCount: number, roles: Map<symbol, PresenceRole>, joinedAt: string}} ChannelEntry */

// ─── Helpers ─────────────────────────────────────────────────────────────────

/** @param {string} slug */
function initChannelPresence(slug) {
	untrack(() => {
		if (!channelPresence[slug])
			channelPresence[slug] = {total: 0, broadcast: 0, autoRadio: 0, byUri: {}}
	})
}

/** @param {string} slug */
function resetChannelPresence(slug) {
	untrack(() => {
		channelPresence[slug] = {total: 0, broadcast: 0, autoRadio: 0, byUri: {}}
	})
}

/**
 * @param {string} slug
 * @param {any} ch
 */
function updateChannelPresence(slug, ch) {
	channelPresence[slug] = parseChannelPresence(ch.presenceState())
}

/** @param {string} slug */
function _ensureChannel(slug) {
	if (channelMap.has(slug)) return channelMap.get(slug)
	initChannelPresence(slug)
	/** @type {ChannelEntry} */
	const entry = {ch: null, watchCount: 0, roles: new Map(), joinedAt: ''}
	const ch = sdk.supabase
		.channel(`presence:channel:${slug}`)
		.on('presence', {event: 'sync'}, () => updateChannelPresence(slug, ch))
		.on('presence', {event: 'join'}, () => updateChannelPresence(slug, ch))
		.on('presence', {event: 'leave'}, () => updateChannelPresence(slug, ch))
		// A reconnect (a backgrounded tab drops its socket) rejoins without our presence.
		.subscribe((/** @type {string} */ status) => {
			if (status === 'SUBSCRIBED' && entry.roles.size) _publish(entry)
		})
	entry.ch = ch
	channelMap.set(slug, entry)
	return entry
}

/** @param {string} slug */
function _maybeCleanup(slug) {
	const entry = channelMap.get(slug)
	if (!entry) return
	if (entry.roles.size === 0 && entry.watchCount === 0) {
		entry.ch.unsubscribe()
		channelMap.delete(slug)
		resetChannelPresence(slug)
	}
}

// ─── App presence ─────────────────────────────────────────────────────────────

/** @type {any} */
let appPresenceChannel = null

export function trackAppPresence() {
	if (appPresenceChannel) return

	appPresenceChannel = sdk.supabase
		.channel('presence:app')
		.on('presence', {event: 'sync'}, () => {
			appPresence.count = parsePresence(appPresenceChannel.presenceState()).count
		})
		.on('presence', {event: 'join'}, () => {
			appPresence.count = parsePresence(appPresenceChannel.presenceState()).count
		})
		.on('presence', {event: 'leave'}, () => {
			appPresence.count = parsePresence(appPresenceChannel.presenceState()).count
		})
		.subscribe(async (status) => {
			if (status === 'SUBSCRIBED') {
				// eslint-disable-next-line svelte/prefer-svelte-reactivity
				await appPresenceChannel.track({joined_at: new Date().toISOString()})
				log.log('app_presence_ready')
			}
		})
}

export async function untrackAppPresence() {
	if (!appPresenceChannel) return
	await appPresenceChannel.untrack()
	appPresenceChannel.unsubscribe()
	appPresenceChannel = null
	appPresence.count = 0
}

// ─── Channel presence ─────────────────────────────────────────────────────────

/** Send this tab's current roles on a channel, or leave it when none are left.
 *  @param {ChannelEntry} entry */
function _publish(entry) {
	/** @type {PresenceRole[]} */
	const roles = []
	for (const r of entry.roles.values()) {
		if (!roles.some((x) => x.mode === r.mode && x.uri === r.uri)) roles.push(r)
	}
	if (!roles.length) return entry.ch.untrack().catch(() => {})
	// mode/uri of the first role keep older clients counting while both are live.
	const payload = {joined_at: entry.joinedAt, roles, ...roles[0]}
	return entry.ch.track(payload).catch(() => {})
}

/**
 * Internal: add one role for this tab on presence:channel:<slug>. Roles from several decks
 * share one connection; each call returns the cleanup that removes just its own role.
 * @param {string} slug
 * @param {PresenceRole['mode']} mode
 * @param {string} uri
 * @returns {() => Promise<void>}
 */
function _trackChannelPresence(slug, mode, uri) {
	const entry = _ensureChannel(slug)
	const id = Symbol(mode)
	if (!entry.roles.size) entry.joinedAt = new Date().toISOString()
	entry.roles.set(id, {mode, uri})
	void _publish(entry)
	return async () => {
		if (!entry.roles.delete(id)) return
		await _publish(entry)
		if (channelMap.get(slug) === entry) _maybeCleanup(slug)
	}
}

// ─── Participants (track self) ────────────────────────────────────────────────

/** A deck listening to the channel's broadcast. Returns its cleanup.
 *  @param {string} slug */
export function trackBroadcastPresence(slug) {
	return _trackChannelPresence(slug, 'broadcast', `@${slug}`)
}

/** The broadcaster's own tab: present on the channel, not one of its listeners.
 *  @param {string} slug */
export function trackHostPresence(slug) {
	return _trackChannelPresence(slug, 'host', `@${slug}`)
}

/**
 * A deck on the channel's auto-radio, for this view. Returns its cleanup.
 * @param {string} slug
 * @param {import('#lib/views.js').View} [view]
 */
export function trackAutoRadioPresence(slug, view) {
	const uri = viewLabel(view ?? {sources: [{channels: [slug]}]}) || `@${slug}`
	return _trackChannelPresence(slug, 'auto-radio', uri)
}

// ─── Observer (channel page — no .track()) ───────────────────────────────────
// Refcounted — overlapping watchers (e.g. global header + channel page) share
// one connection and only tear it down when the last one leaves.

/** @param {string} slug */
export function watchPresence(slug) {
	_ensureChannel(slug).watchCount++
}

/** @param {string} slug */
export function unwatchPresence(slug) {
	const entry = channelMap.get(slug)
	if (!entry || entry.watchCount === 0) return
	entry.watchCount--
	_maybeCleanup(slug)
}
