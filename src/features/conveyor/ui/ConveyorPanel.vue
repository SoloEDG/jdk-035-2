<script setup lang="ts">
import { computed } from "vue";
import { ArrowRight, GitFork, LockKeyhole, Volume2, Waypoints } from "lucide-vue-next";
import { cellKey, type Cell } from "@/shared/grid";
import type { JunctionChoices, Level } from "@/shared/world";
import type { Guard } from "@/features/patrol";
import type { Actor } from "@/features/player";
import { arrowDirectionAt } from "../model/network";
import { enumerateJunctionOutcomes, type JunctionOutcome } from "../model/enumerate";

const props = defineProps<{
  level: Level;
  actor: Actor;
  guards: readonly Guard[];
  choices: JunctionChoices;
  coreSecured: boolean;
}>();

const emit = defineEmits<{ choose: [junctionId: string, choice: "first" | "second"] }>();

interface SnapshotUnit {
  id: string;
  cell: Cell;
}

const units = computed<SnapshotUnit[]>(() => [
  { id: "player", cell: props.actor.cell },
  ...props.guards.map((guard) => ({ id: guard.route.id, cell: guard.cell }))
]);

const onConveyor = computed(() =>
  units.value.filter((unit) => arrowDirectionAt(props.level, unit.cell, props.choices) !== null)
);

const enumeration = computed(() =>
  enumerateJunctionOutcomes(
    props.level,
    units.value.map((unit) => ({ id: unit.id, cell: unit.cell })),
    props.guards,
    props.choices,
    props.coreSecured
  )
);

const activeJunctionIds = computed(() => new Set(enumeration.value.activeJunctions));

function unitName(id: string) {
  if (id === "player") return "玩家";
  const guard = props.guards.find((item) => item.route.id === id);
  return guard ? `守卫 ${id}·${guard.route.label}` : `守卫 ${id}`;
}

function coordinate(cell: Cell) {
  return `${String.fromCharCode(65 + cell.y)}${cell.x + 1}`;
}

function optionText(junctionId: string, choice: "first" | "second") {
  const junction = props.level.junctions.find((item) => item.id === junctionId);
  return junction ? junction.options[choice].label : choice;
}

function choiceSummary(outcome: JunctionOutcome) {
  return [...activeJunctionIds.value]
    .map((id) => `${id}：${optionText(id, outcome.choices[id])}`)
    .join("　");
}

function destinationList(outcome: JunctionOutcome) {
  return [...outcome.result.destinations.entries()]
    .filter(([id]) => outcome.result.moved.has(id))
    .map(([id, cell]) => `${unitName(id)} → ${coordinate(cell)}`);
}

function stopList(outcome: JunctionOutcome) {
  return outcome.result.stopped.map((stop) => `${unitName(stop.unit)}（${stop.reason === "wall" ? "撞墙" : stop.reason === "collision" ? "同格冲突" : "链停"}）`);
}

const grouped = computed(() => {
  const groups: { transported: number; items: JunctionOutcome[] }[] = [];
  for (const outcome of enumeration.value.outcomes) {
    const group = groups.find((item) => item.transported === outcome.transported);
    if (group) group.items.push(outcome);
    else groups.push({ transported: outcome.transported, items: [outcome] });
  }
  return groups;
});

const extractionIds = computed(() => new Set(enumeration.value.extractionMoves.map((outcome) => outcome.fingerprint)));
const bestIds = computed(() => new Set(enumeration.value.best.map((outcome) => outcome.fingerprint)));
</script>

<template>
  <section class="status-section conveyor-section" aria-labelledby="conveyor-heading">
    <div class="section-heading">
      <h2 id="conveyor-heading"><Waypoints :size="15" /> 箭头回路</h2>
      <span class="phase-text">每回合输送一次</span>
    </div>

    <p v-if="!onConveyor.length" class="conveyor-empty">本回合没有单位站在箭头地板上</p>
    <template v-else>
      <p class="conveyor-riders">
        传送站位：<b>{{ onConveyor.map((unit) => unitName(unit.id)).join("、") }}</b>
      </p>

      <div v-if="activeJunctionIds.size" class="junction-switch" role="group" aria-label="岔口择向">
        <p class="switch-title"><GitFork :size="13" /> 传送开始前择向（正在使用的岔口）</p>
        <div v-for="junction in level.junctions.filter((item) => activeJunctionIds.has(item.id))" :key="junction.id" class="junction-row">
          <span class="junction-id">{{ junction.id }}</span>
          <button
            v-for="choice in (['first', 'second'] as const)"
            :key="choice"
            type="button"
            class="junction-option"
            :class="{ selected: choices[junction.id] === choice }"
            :aria-pressed="choices[junction.id] === choice"
            @click="emit('choose', junction.id, choice)"
          >
            {{ junction.options[choice].label }}
          </button>
        </div>
      </div>

      <div class="outcome-groups">
        <div v-for="group in grouped" :key="group.transported" class="outcome-group" :class="{ maximal: group.transported === enumeration.maximum }">
          <p class="group-title">
            合法传送 <b>{{ group.transported }}</b> 人
            <span v-if="group.transported === enumeration.maximum" class="max-badge">最大</span>
          </p>
          <ul>
            <li v-for="outcome in group.items" :key="outcome.fingerprint" class="outcome-item"
              :class="{ extraction: extractionIds.has(outcome.fingerprint), best: bestIds.has(outcome.fingerprint) }">
              <p class="outcome-choice">{{ choiceSummary(outcome) }}</p>
              <p v-if="destinationList(outcome).length" class="outcome-dest">
                <ArrowRight :size="12" />{{ destinationList(outcome).join("；") }}
              </p>
              <p v-if="stopList(outcome).length" class="outcome-stop"><LockKeyhole :size="12" />{{ stopList(outcome).join("；") }}</p>
              <p v-if="extractionIds.has(outcome.fingerprint)" class="extraction-tag">
                <Volume2 :size="12" /> 携芯玩家被带离巡查区
              </p>
            </li>
          </ul>
        </div>
      </div>
    </template>

    <p class="conveyor-note">传送只按真正经过的格产生金属声与任务状态；撞墙、同格冲突或依赖格未腾空时，整条依赖链同时停住。</p>
  </section>
</template>
