<script setup lang="ts">
import { computed } from "vue";
import { ChevronUp, Cpu, Flag, GitFork, Radio, ScanLine } from "lucide-vue-next";
import { cellKey, sameCell, type Cell, type Direction } from "@/shared/grid";
import type { GuardMode, JunctionChoices, Level } from "@/shared/world";
import { conveyorCells } from "@/features/conveyor";

const props = defineProps<{
  level: Level;
  player: { cell: Cell; facing: Direction };
  guards: readonly { id: string; cell: Cell; facing: Direction; mode: GuardMode; target: Cell | null }[];
  visibility: Set<string>;
  secured: boolean;
  choices: JunctionChoices;
}>();

const facingAngle: Record<Direction, number> = { north: 0, east: 90, south: 180, west: 270 };
const conveyor = computed(() => {
  const byCell = new Map<string, { direction: Direction | null; junctionId: string | null }>();
  for (const entry of conveyorCells(props.level)) {
    if (entry.junction) {
      const direction = entry.junction.options[props.choices[entry.junction.id]].direction;
      byCell.set(cellKey(entry.cell), { direction, junctionId: entry.junction.id });
    } else {
      byCell.set(cellKey(entry.cell), { direction: entry.direction, junctionId: null });
    }
  }
  return byCell;
});
const cells = computed(() => props.level.tiles.map((tile, i) => {
  const cell = { x: i % props.level.columns, y: Math.floor(i / props.level.columns) };
  const key = cellKey(cell);
  return {
    key, tile, guard: props.guards.find((guard) => sameCell(guard.cell, cell)),
    signal: props.guards.some((guard) => guard.target && sameCell(guard.target, cell)),
    visible: props.visibility.has(key),
    player: sameCell(props.player.cell, cell),
    objective: !props.secured && sameCell(props.level.objective, cell),
    exit: sameCell(props.level.exit, cell),
    arrow: conveyor.value.get(key) ?? null
  };
}));
</script>

<template>
  <div class="map-frame">
    <div class="map-ruler map-ruler-x" aria-hidden="true">
      <span v-for="column in level.columns" :key="column">{{ String(column).padStart(2, '0') }}</span>
    </div>
    <div class="map-ruler map-ruler-y" aria-hidden="true">
      <span v-for="row in level.rows" :key="row">{{ String.fromCharCode(64 + row) }}</span>
    </div>
    <div class="map-grid" :style="{ '--columns': level.columns }" role="img" :aria-label="`行动地图，玩家位于 ${String.fromCharCode(65 + player.cell.y)}${player.cell.x + 1}`">
      <div v-for="cell in cells" :key="cell.key" class="tile" :class="[cell.tile, { 'in-sight': cell.visible }]"
        :data-cell="cell.key" :data-terrain="cell.tile" :data-visible="cell.visible || undefined">
        <i v-if="cell.tile === 'shelf'" class="shelf-lines" aria-hidden="true" />
        <template v-if="cell.arrow">
          <ChevronUp v-if="cell.arrow.direction" class="tile-icon arrow-marker"
            :class="{ 'junction-arrow': cell.arrow.junctionId }"
            :style="{ transform: `rotate(${facingAngle[cell.arrow.direction]}deg)` }" aria-hidden="true" />
          <GitFork v-if="cell.arrow.junctionId" class="junction-fork" aria-hidden="true" />
          <span v-if="cell.arrow.junctionId" class="junction-tag">{{ cell.arrow.junctionId }}</span>
        </template>
        <ScanLine v-if="cell.exit" class="tile-icon exit-marker" :class="{ ready: secured }" />
        <Flag v-if="cell.exit" class="tile-icon exit-flag" :class="{ ready: secured }" />
        <Cpu v-if="cell.objective" class="tile-icon objective-marker" />
        <Radio v-if="cell.signal" class="tile-icon clue-marker" />
        <div v-if="cell.guard" class="unit guard" :class="cell.guard.mode" :data-guard="cell.guard.id"
          :style="{ '--facing': `${facingAngle[cell.guard.facing]}deg` }">
          <ChevronUp class="indicator" aria-hidden="true" /><span>{{ cell.guard.id }}</span>
        </div>
        <div v-if="cell.player" class="unit player" :style="{ '--facing': `${facingAngle[player.facing]}deg` }" data-player>
          <ChevronUp class="indicator" aria-hidden="true" /><span />
        </div>
      </div>
    </div>
  </div>
</template>
