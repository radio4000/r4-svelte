/**
 * Split the fetched channels for the review.
 * `channels`: those with a slug and not quarantined, the ones to review.
 * `trackSlugs`: every slug, sorted and unique, quarantined included: the tracks query's key.
 * Quarantining or releasing must keep that key, and so its data: a new key fetches every
 * track again, and until then channels score without their tracks and fall out of the review.
 * @template {{slug?: string | null}} T
 * @param {T[]} channels
 * @param {Set<string>} quarantinedSlugs
 * @returns {{channels: T[], trackSlugs: string[]}}
 */
export function splitReview(channels, quarantinedSlugs) {
	const withSlug = channels.filter((ch) => !!ch.slug)
	return {
		channels: withSlug.filter((ch) => !quarantinedSlugs.has(/** @type {string} */ (ch.slug))),
		trackSlugs: [...new Set(withSlug.map((ch) => /** @type {string} */ (ch.slug)))].sort()
	}
}
