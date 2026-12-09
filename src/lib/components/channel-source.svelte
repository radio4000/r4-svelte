<script>
	/** The channel a track comes from, as a small link: avatar and name. Track rows and run headers share it. */
	import {resolve} from '$app/paths'
	import {channelsCollection} from '#lib/collections/channels.js'
	import ChannelAvatar from '#lib/components/channel-avatar.svelte'

	/** @type {{slug: string}} */
	const {slug} = $props()
	// The name and avatar once the channel is synced; the slug until then
	const channel = $derived([...channelsCollection.state.values()].find((c) => c.slug === slug))
</script>

<a class="channel-source" href={resolve('/[slug]', {slug})}>
	<ChannelAvatar id={channel?.image} size={64} />
	<span>{channel?.name || slug}</span>
</a>

<style>
	.channel-source {
		display: inline-flex;
		align-items: center;
		gap: 0.3em;
		max-width: 100%;
		padding: 2px 0.5em 2px 2px;
		border-radius: 999px;
		font-size: var(--font-2);
		color: light-dark(var(--gray-11), var(--gray-10));
		text-decoration: none;
		transition: background 0.15s;
		span {
			overflow: hidden;
			text-overflow: ellipsis;
			white-space: nowrap;
		}
		:global(img, .fallback) {
			flex: none;
			width: 1rem;
			height: 1rem;
			border-radius: 50%;
			object-fit: cover;
		}
		&:focus-visible {
			background: var(--color-control-hover);
		}
		@media (hover: hover) and (pointer: fine) {
			&:hover {
				background: var(--color-control-hover);
				color: var(--gray-12);
			}
		}
	}
</style>
