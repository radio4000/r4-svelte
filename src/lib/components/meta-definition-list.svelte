<script>
	let {children} = $props()
</script>

<dl class="meta-list">
	{@render children?.()}
</dl>

<style>
	/* Label/value rows split by a hairline, labels muted like dl.meta in layout.css.
	   Stacks to label-over-value on narrow screens. */
	.meta-list {
		--meta-row-border: 1px solid
			color-mix(
				in oklch,
				var(--color-interface-border) calc(var(--border-opacity) * 100%),
				transparent
			);
		display: grid;
		grid-template-columns: minmax(8rem, max-content) minmax(0, 1fr);
		align-items: start;
		margin: 0;
		font-size: var(--font-4);
	}

	.meta-list :global(dt),
	.meta-list :global(dd) {
		margin: 0;
		padding-block: var(--space-2);
		border-top: var(--meta-row-border);
	}

	.meta-list :global(dt:first-of-type),
	.meta-list :global(dt:first-of-type + dd) {
		border-top: none;
	}

	.meta-list :global(dt) {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
		color: var(--gray-10);
		padding-inline-end: var(--space-3);
		white-space: nowrap;
	}

	.meta-list :global(dd) {
		min-width: 0;
		overflow-wrap: anywhere;
	}

	.meta-list :global(dd img) {
		display: block;
		max-width: min(100%, 320px);
		height: auto;
		border-radius: var(--border-radius);
	}

	@media (max-width: 520px) {
		.meta-list {
			grid-template-columns: minmax(0, 1fr);
		}

		.meta-list :global(dt) {
			padding-block-end: 0;
			padding-inline-end: 0;
		}

		.meta-list :global(dd) {
			border-top: none;
			padding-block-start: var(--space-1);
		}
	}
</style>
