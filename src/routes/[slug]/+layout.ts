import {viewFromUrl} from '#lib/views.js'
import {browser} from '$app/env'
import {error, redirect} from '@sveltejs/kit'
import {resolve} from '$app/paths'
import {sdk} from '@radio4000/sdk'
import {isMissingRow} from './not-found'
import {normalizeTrackMedia, preloadChannelTracks} from '#lib/collections/tracks.js'
import {SECTION_TRACK_LIMIT} from '#lib/config.js'
import {isLocalChannelSlug} from '#lib/app-state.svelte.js'
import type {Channel, Track} from '#lib/types.js'

export const ssr = true

const PRIVATE_ROUTE_IDS = new Set([
	'/[slug]/edit',
	'/[slug]/batch-edit',
	'/[slug]/delete',
	'/[slug]/backup',
	'/[slug]/doctor',
	'/[slug]/tracks/[tid]/delete',
	'/[slug]/tracks/[tid]/(tabs)/edit'
])

/** Private routes that also work on a channel imported into this browser, which no account owns. */
const LOCAL_ROUTE_IDS = new Set(['/[slug]/delete', '/[slug]/backup'])

export async function load({url, route, params}) {
	const routeId = route.id ?? ''
	const isLocal = browser && LOCAL_ROUTE_IDS.has(routeId) && isLocalChannelSlug(params.slug)
	if (PRIVATE_ROUTE_IDS.has(routeId) && !isLocal) {
		const {
			data: {user}
		} = await sdk.supabase.auth.getUser()
		if (!user) {
			const redirectTo = `${url.pathname}${url.search}`
			throw redirect(307, `${resolve('auth')}?redirect=${encodeURIComponent(redirectTo)}`)
		}
		const canEdit = await sdk.channels.canEditChannel(params.slug)
		if (!canEdit) {
			throw redirect(307, resolve('/[slug]', {slug: params.slug}))
		}
	}

	// Fetch only on the server; the browser reads the collections, and on hydration
	// +layout.svelte reuses the server's data via hydratable().
	if (browser) {
		preloadChannelTracks(params.slug)
		return {view: viewFromUrl(url), channel: null, tracks: []}
	}

	// Server data feeds the first render (SSR + hydration); live queries take
	// over once synced. A failed track list is not worth failing the page over.
	const [{data: channel, error: channelError}, {data: tracks}] = await Promise.all([
		sdk.channels.readChannel(params.slug),
		sdk.channels.readChannelTracks(params.slug, SECTION_TRACK_LIMIT)
	])

	if (!channel) {
		if (channelError && !isMissingRow(channelError))
			error(500, `Could not load channel @${params.slug}`)
		error(404, `Channel not found: @${params.slug}`)
	}

	return {
		view: viewFromUrl(url),
		channel: (channel as Channel) ?? null,
		tracks: ((tracks ?? []) as Track[]).map(normalizeTrackMedia)
	}
}
