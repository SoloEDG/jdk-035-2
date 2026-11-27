import { cellKey, type Cell } from "@/shared/grid";
import type { JunctionChoices, Level } from "@/shared/world";
import { canSee } from "@/features/alert/lib/vision";
import type { Guard } from "@/features/patrol";
import { resolveConveyor, type ConveyorResult, type ConveyorUnit } from "./network";

export interface JunctionOutcome {
  readonly choices: JunctionChoices;
  readonly result: ConveyorResult;
  /** 本结果中成功传送的单位总数。 */
  readonly transported: number;
  /** 携芯玩家是否被带离巡查区（玩家在回路上且终点不在巡查区）。 */
  readonly carriesCoreOutOfPatrol: boolean;
  /** 结果指纹：单位→终点，用于去重「不同结果」。 */
  readonly fingerprint: string;
}

export interface JunctionEnumeration {
  /** 正在使用的岔口（传送开始时有单位站立）。 */
  readonly activeJunctions: readonly string[];
  /** 去重后的所有不同结果，按传送人数降序。 */
  readonly outcomes: readonly JunctionOutcome[];
  /** 最大合法传送人数。 */
  readonly maximum: number;
  /** 达到最大人数的结果。 */
  readonly best: readonly JunctionOutcome[];
  /** 同属最大人数时，能把携芯玩家带离巡查区的走法。 */
  readonly extractionMoves: readonly JunctionOutcome[];
}

/**
 * 巡查区：守卫巡逻路线覆盖的格，并并入各守卫当前视野锥。
 * 携芯玩家的终点落在巡查区之外即视为「带离巡查区」。
 */
export function patrolZone(level: Level, guards: readonly Guard[]): Set<string> {
  const zone = new Set<string>();
  for (const guard of guards) {
    for (const point of guard.route.points) zone.add(cellKey(point));
    for (let y = 0; y < level.rows; y++) {
      for (let x = 0; x < level.columns; x++) {
        const cell: Cell = { x, y };
        if (canSee(level, guard.cell, guard.facing, cell)) zone.add(cellKey(cell));
      }
    }
  }
  return zone;
}

function choiceCartesian(active: readonly { id: string }[]): JunctionChoices[] {
  let combinations: JunctionChoices[] = [{}];
  for (const junction of active) {
    const next: JunctionChoices[] = [];
    for (const partial of combinations) {
      next.push({ ...partial, [junction.id]: "first" });
      next.push({ ...partial, [junction.id]: "second" });
    }
    combinations = next;
  }
  return combinations;
}

/**
 * 对「正在使用的岔口」枚举全部择向组合，列出能让最多角色合法传送的
 * 所有不同结果；同人数时标注哪些走法能把携芯玩家带离巡查区。
 *
 * @param coreSecured 玩家是否已携带档案核心
 */
export function enumerateJunctionOutcomes(
  level: Level,
  units: readonly ConveyorUnit[],
  guards: readonly Guard[],
  baseChoices: JunctionChoices,
  coreSecured: boolean
): JunctionEnumeration {
  const probe = resolveConveyor(level, units, baseChoices);
  const active = probe.activeJunctions;
  const zone = patrolZone(level, guards);

  const distinct = new Map<string, JunctionOutcome>();
  for (const choices of choiceCartesian(active)) {
    const merged: JunctionChoices = { ...baseChoices, ...choices };
    const result = resolveConveyor(level, units, merged);
    const fingerprint = [...result.destinations.entries()]
      .map(([id, cell]) => `${id}->${cellKey(cell)}`)
      .sort()
      .join("|");
    if (distinct.has(fingerprint)) continue;

    const playerStart = units.find((unit) => unit.id === "player")?.cell;
    const playerEnd = result.destinations.get("player");
    const onConveyor = playerStart !== undefined && result.moved.has("player");
    const carriesCoreOutOfPatrol = coreSecured && onConveyor && !!playerEnd && !zone.has(cellKey(playerEnd));

    distinct.set(fingerprint, {
      choices: merged,
      result,
      transported: result.moved.size,
      carriesCoreOutOfPatrol,
      fingerprint
    });
  }

  const outcomes = [...distinct.values()].sort((a, b) => b.transported - a.transported);
  const maximum = outcomes[0]?.transported ?? 0;
  const best = outcomes.filter((outcome) => outcome.transported === maximum);
  const extractionMoves = best.filter((outcome) => outcome.carriesCoreOutOfPatrol);

  return {
    activeJunctions: active.map((junction) => junction.id),
    outcomes,
    maximum,
    best,
    extractionMoves
  };
}
