<script>
	import {resolve} from '$app/paths'
	import BackLink from '#lib/components/back-link.svelte'
	import Icon from '#lib/components/icon.svelte'
	import Seo from '#lib/components/seo.svelte'
</script>

<Seo title="Admin" plain />

<article class="focused constrained">
	<header>
		<BackLink href={resolve('/menu')} />
		<h1>Admin</h1>
	</header>
	<menu class="nav-vertical">
		<a href={resolve('/admin/spam')}>
			<Icon icon="eye-close" />
			Spam angel
		</a>
	</menu>
</article>
