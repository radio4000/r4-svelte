import {describe, expect, it} from 'vitest'
import {detachFromBroadcast, listeningBehind} from './deck-mode'
import type {Deck} from '#lib/types.js'

const deck = (fields: Partial<Deck>) => fields as Deck

describe('listener takeover', () => {
	it('detaches only a listening deck', () => {
		const local = deck({})
		detachFromBroadcast(local)
		expect(local.listening_detached).toBeUndefined()
		const listener = deck({listening_to_channel_id: 'c'})
		detachFromBroadcast(listener)
		expect(listener.listening_detached).toBe(true)
	})

	it('is behind when drifted or detached', () => {
		expect(listeningBehind(deck({listening_to_channel_id: 'c'}))).toBe(false)
		expect(listeningBehind(deck({listening_to_channel_id: 'c', listening_drifted: true}))).toBe(
			true
		)
		expect(listeningBehind(deck({listening_to_channel_id: 'c', listening_detached: true}))).toBe(
			true
		)
		expect(listeningBehind(deck({listening_detached: true}))).toBe(false)
	})
})
