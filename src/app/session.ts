import { cellKey, sameCell } from "@/shared/grid";
import type { Command, GuardPerception, JunctionChoices, RunEvent } from "@/shared/world";
import { archive, terrainAt, terrainRules } from "@/features/map";
import { createActor, resolveCommand, stances, type Actor } from "@/features/player";
import { advanceGuardsExceptRiders, createGuards, respondToClues, type Guard } from "@/features/patrol";
import { measure } from "@/features/alert";
import { describeTurn, initialEvent, markObjective, type Objective } from "@/features/mission";
import { arrowDirectionAt, resolveConveyor, type ConveyorResult, type ConveyorUnit } from "@/features/conveyor";

export interface Session {
  readonly turn: number;
  readonly actor: Actor;
  readonly guards: readonly Guard[];
  readonly readings: readonly GuardPerception[];
  readonly objective: Objective;
  readonly log: readonly RunEvent[];
  /** 两个岔口当前的择向（传送开始前可调整）。 */
  readonly choices: JunctionChoices;
  /** 上一回合传送阶段的裁决结果，供面板复盘。 */
  readonly conveyor: ConveyorResult | null;
}

export function defaultChoices(): JunctionChoices {
  return Object.fromEntries(archive.junctions.map((junction) => [junction.id, "first"]));
}

export function startSession(): Session {
  return {
    turn: 0,
    actor: createActor(archive.start),
    guards: createGuards(archive),
    readings: [],
    objective: { phase: "retrieve", securedAt: null },
    log: [initialEvent],
    choices: defaultChoices(),
    conveyor: null
  };
}

export function setJunctionChoice(session: Session, junctionId: string, choice: "first" | "second"): Session {
  if (session.objective.phase === "escaped" || session.objective.phase === "caught") return session;
  if (!archive.junctions.some((junction) => junction.id === junctionId)) return session;
  return { ...session, choices: { ...session.choices, [junctionId]: choice } };
}

function conveyorUnits(actor: Actor, guards: readonly Guard[]): ConveyorUnit[] {
  return [
    { id: "player", cell: actor.cell },
    ...guards.map((guard) => ({ id: guard.route.id, cell: guard.cell }))
  ];
}

export function applyCommand(session: Session, command: Command): Session {
  if (session.objective.phase === "escaped" || session.objective.phase === "caught") return session;
  const movement = resolveCommand(archive, session.actor, command, session.guards.map((guard) => guard.cell));
  if (!movement) return session;

  const turn = session.turn + 1;
  const contactBefore = session.guards.some((guard) => sameCell(guard.cell, movement.actor.cell));

  // 正常步结束后，站在箭头/岔口上的单位成为本回合「骑手」。
  const units = conveyorUnits(movement.actor, session.guards);
  const riderCells = new Set(
    units.filter((unit) => arrowDirectionAt(archive, unit.cell, session.choices) !== null).map((unit) => cellKey(unit.cell))
  );

  // 守卫的正常一步：回路上的守卫跳过巡逻，其余守卫不得走入骑手格。
  const patrolled = advanceGuardsExceptRiders(archive, session.guards, riderCells);

  // 传送阶段：玩家与守卫骑手同时移动，整体重判、链停到不动点。
  const conveyor = resolveConveyor(archive, conveyorUnits(movement.actor, patrolled), session.choices);

  let actor = movement.actor;
  const guards = patrolled.map((guard) => {
    const destination = conveyor.destinations.get(guard.route.id);
    if (!destination || sameCell(destination, guard.cell)) return guard;
    return { ...guard, cell: destination, facing: arrowDirectionAt(archive, destination, session.choices) ?? guard.facing };
  });
  const playerDestination = conveyor.destinations.get("player");
  if (playerDestination && !sameCell(playerDestination, actor.cell)) {
    actor = { ...actor, cell: playerDestination, facing: arrowDirectionAt(archive, playerDestination, session.choices) ?? actor.facing };
  }

  // 感知只按真正经过的格产生：正常步轨迹 + 传送目的格。
  const sensors = guards.map((guard) => ({ id: guard.route.id, cell: guard.cell, facing: guard.facing }));
  const trace = [...movement.crossed, ...(conveyor.moved.has("player") && playerDestination ? [playerDestination] : [])];
  const measuredTrace = trace.length ? trace : [actor.cell];

  // 金属声只来自真正踩上的金属板；传送仅在目的格发声。
  const footsteps = [...movement.footsteps];
  if (conveyor.moved.has("player") && playerDestination) {
    const volume = Math.max(0, stances[actor.stance].volume + terrainRules[terrainAt(archive, playerDestination)].noise);
    if (volume > 0) footsteps.push({ cell: playerDestination, volume });
  }

  const readings = measure(archive, sensors, measuredTrace, footsteps, session.readings, stances[actor.stance].sightGain);
  const alertedGuards = respondToClues(guards, readings);
  const caught = contactBefore || alertedGuards.some((guard) => sameCell(guard.cell, actor.cell))
    || readings.some((reading) => reading.points >= 100);
  const objective = markObjective(archive, session.objective, measuredTrace, caught, turn);
  const identified = alertedGuards.filter((guard, index) => guard.mode === "investigate" && guards[index].mode !== guard.mode)
    .map((guard) => guard.route.id);
  const turnEvents = describeTurn({ turn, before: session.objective, after: objective, observations: readings, identified });
  const conveyorEvents = describeConveyor(conveyor, turn);
  return {
    ...session,
    turn,
    actor,
    guards: alertedGuards,
    readings,
    objective,
    conveyor,
    log: [...session.log, ...turnEvents, ...conveyorEvents].slice(-24)
  };
}

function describeConveyor(result: ConveyorResult, turn: number): RunEvent[] {
  if (!result.moved.size && !result.stopped.length) return [];
  const events: RunEvent[] = [];
  if (result.moved.size) {
    const riders = [...result.moved].map((id) => (id === "player" ? "玩家" : `守卫 ${id}`)).join("、");
    events.push({ turn, tone: "neutral", text: `箭头回路传送：${riders} 同时移动` });
  }
  for (const stop of result.stopped) {
    const who = stop.unit === "player" ? "玩家" : `守卫 ${stop.unit}`;
    events.push({ turn, tone: "alert", text: `传送链停：${who}（${stop.detail}）` });
  }
  return events;
}
