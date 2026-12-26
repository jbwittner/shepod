<!-- Shown once the core serves a newer page: this one may no longer read what the core answers. -->
<div
  role="status"
  class="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-warning bg-surface px-5 py-2.5"
>
  <p class="m-0 min-w-0">
    Shepod was updated. Reload the page to go on: a message that is not sent yet is lost.
  </p>
  <button
    type="button"
    onclick={() => {
      location.reload();
    }}
    class="ml-auto min-h-11 cursor-pointer rounded-lg border-0 bg-brand px-4 font-semibold text-on-brand"
  >
    Reload
  </button>
</div>
