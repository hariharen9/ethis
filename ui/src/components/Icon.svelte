<script lang="ts">
  import { icon } from './icons'
  let { name }: { name: string } = $props()
</script>

<span class="icon">{@html icon(name)}</span>

<style>
  .icon { display: inline-flex; flex: none }
</style>
