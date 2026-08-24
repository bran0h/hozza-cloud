<script setup lang="ts">
import { SORT_LABELS, type SortKey } from '~/composables/useDrivePrefs'

/**
 * The sortable column header for the list view.
 *
 * Shared by the drive and the public share view: the two showed the same table
 * with the same columns, and keeping a second copy of the track definition in
 * another file is how a header ends up sitting over the wrong columns.
 */
const COLUMNS: Array<{ key: SortKey; cls: string }> = [
  { key: 'name', cls: 'col-name' },
  { key: 'type', cls: 'col-type' },
  { key: 'owner', cls: 'col-owner' },
  { key: 'size', cls: 'col-size' },
  { key: 'created', cls: 'col-date' },
  { key: 'modified', cls: 'col-date last' },
]

const { sortKey, sortDir, setSort } = useDrivePrefs()
</script>

<template>
  <div class="list-head">
    <button
      v-for="c in COLUMNS"
      :key="c.key"
      type="button"
      class="col-btn"
      :class="[c.cls, { active: sortKey === c.key }]"
      :aria-sort="sortKey === c.key ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'"
      @click="setSort(c.key)"
    >
      {{ SORT_LABELS[c.key] }}
      <span
        v-if="sortKey === c.key"
        class="dir"
        :class="{ desc: sortDir === 'desc' }"
        aria-hidden="true"
        >↑</span
      >
    </button>
  </div>
</template>

<style scoped>
/*
 * The list header's track definition must match ItemRow's `.browser-row`
 * exactly — a test asserts the two strings are identical, which is far easier
 * to read as CSS than as an arbitrary Tailwind value repeated across files.
 */
.list-head {
  display: grid;
  grid-template-columns: minmax(260px, 1fr) 120px 150px 88px 160px 160px 36px;

  /* Matches ItemRow.vue — the two must stay in step. */
  min-width: 980px;
  gap: 12px;
  padding: 0 12px 8px;
  margin-bottom: 6px;
  font-size: 11px;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  opacity: 0.55;
  user-select: none;
  -webkit-user-select: none;
  border-bottom: 1px solid var(--color-line);
}

.col-btn {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  /* One line, like the cells below it — a wrapped header shifts every row. */
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  margin: -2px -4px;
  padding: 2px 4px;
  font: inherit;
  color: inherit;
  text-transform: inherit;
  letter-spacing: inherit;
  background: none;
  border: 0;
  border-radius: 4px;
  cursor: pointer;
}
.col-btn:hover {
  background: rgb(128 128 128 / 14%);
}
.col-btn:focus-visible {
  outline: 2px solid var(--color-brand);
  outline-offset: 1px;
}
.col-btn.active {
  font-weight: 600;
  opacity: 1;
}
.col-size {
  justify-content: flex-end;
  text-align: right;
}

/* Rotated by a class rather than swapped, so the direction change animates. */
.dir {
  display: inline-block;
  font-size: 13px;
  line-height: 1;
  transition: transform 0.18s ease;
}
.dir.desc {
  transform: rotate(180deg);
}
</style>
