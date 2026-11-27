import { addCell, cellKey, directions, sameCell, type Cell, type Direction } from "@/shared/grid";
import type { ArrowTile, Junction, JunctionChoices, Level } from "@/shared/world";
import { isWalkable } from "@/features/map/lib/layout";

export interface ConveyorUnit {
  readonly id: "player" | string;
  readonly cell: Cell;
}

export interface StopCause {
  readonly unit: "player" | string;
  readonly reason: "wall" | "collision" | "jammed";
  readonly detail: string;
}

export interface ConveyorResult {
  /** 所有单位（含未移动者）传送后的位置。 */
  readonly destinations: ReadonlyMap<string, Cell>;
  /** 实际发生移动的单位。 */
  readonly moved: ReadonlySet<string>;
  /** 每位移动单位真正经过的格（仅目的格，决定金属声与任务状态）。 */
  readonly crossed: ReadonlyMap<string, Cell>;
  /** 未能移动的单位及原因。 */
  readonly stopped: readonly StopCause[];
  /** 本次参与传送的岔口（其上有单位）。 */
  readonly activeJunctions: readonly Junction[];
  /** 每个连通部件内实际移动的单位数。 */
  readonly ridersByComponent: ReadonlyMap<number, number>;
}

interface Node {
  cell: Cell;
  direction: Direction;
  junctionId: string | null;
}

function buildNodes(level: Level): Map<string, Node> {
  const nodes = new Map<string, Node>();
  for (const arrow of level.arrows) nodes.set(cellKey(arrow.cell), { cell: arrow.cell, direction: arrow.direction, junctionId: null });
  for (const junction of level.junctions) {
    nodes.set(cellKey(junction.cell), { cell: junction.cell, direction: junction.options.first.direction, junctionId: junction.id });
  }
  return nodes;
}

/** 某格在给定岔口选择下的箭头指向；非回路格返回 null。 */
export function arrowDirectionAt(level: Level, cell: Cell, choices: JunctionChoices): Direction | null {
  const key = cellKey(cell);
  const junction = level.junctions.find((item) => cellKey(item.cell) === key);
  if (junction) return junction.options[choices[junction.id]].direction;
  return level.arrows.find((arrow) => cellKey(arrow.cell) === key)?.direction ?? null;
}

function targetOf(node: Node, choice: "first" | "second", level: Level): Cell {
  let direction = node.direction;
  if (node.junctionId) {
    const junction = level.junctions.find((item) => item.id === node.junctionId);
    direction = junction!.options[choice].direction;
  }
  return addCell(node.cell, directions[direction]);
}

/**
 * 无向连通部件：把固定箭头格与岔口格按相邻（四向）关系合并。
 * 若有人在正常步离开箭头，必须按新的站位重新计算整个相连部分。
 */
export function connectedComponents(level: Level): readonly (readonly Cell[])[] {
  const nodes = buildNodes(level);
  const seen = new Set<string>();
  const components: Cell[][] = [];
  for (const key of nodes.keys()) {
    if (seen.has(key)) continue;
    const queue = [key];
    const group: Cell[] = [];
    seen.add(key);
    while (queue.length) {
      const current = queue.pop()!;
      const node = nodes.get(current)!;
      group.push(node.cell);
      for (const offset of Object.values(directions)) {
        const neighborKey = cellKey(addCell(node.cell, offset));
        if (nodes.has(neighborKey) && !seen.has(neighborKey)) {
          seen.add(neighborKey);
          queue.push(neighborKey);
        }
      }
    }
    components.push(group);
  }
  return components;
}

function componentIndexOf(level: Level): Map<string, number> {
  const index = new Map<string, number>();
  connectedComponents(level).forEach((group, component) => {
    for (const cell of group) index.set(cellKey(cell), component);
  });
  return index;
}

/**
 * 传送阶段：玩家与守卫同时移动。
 *
 * 规则（逐回合重新判定，不做逐格抢占）：
 * 1. 箭头指向墙/架子 → 该单位停住；
 * 2. 两个单位申请同一目的格 → 申请双方都停住；
 * 3. 目的格是另一个没有移动的单位所占的回路格 → 停住；
 * 4. 因此形成的依赖链整体停住：闭环节拍可整体轮换，任何一环卡死，
 *    依赖其先腾空的下游链路全部停在原地。
 * 迭代到不动点，每一轮都是全体同步评估。
 */
export function resolveConveyor(
  level: Level,
  units: readonly ConveyorUnit[],
  choices: JunctionChoices
): ConveyorResult {
  const nodes = buildNodes(level);
  const componentOf = componentIndexOf(level);
  const byCell = new Map<string, ConveyorUnit>();
  const riders: ConveyorUnit[] = [];
  for (const unit of units) {
    byCell.set(cellKey(unit.cell), unit);
    if (nodes.has(cellKey(unit.cell))) riders.push(unit);
  }

  const stopped: StopCause[] = [];
  const destinations = new Map<string, Cell>();
  const moved = new Set<string>();
  const crossed = new Map<string, Cell>();
  const activeJunctions: Junction[] = [];
  const ridersByComponent = new Map<number, number>();

  // 没有任何单位站在回路上：整个相连部分重新判定后为空，直接返回。
  if (!riders.length) {
    return { destinations, moved, crossed, stopped, activeJunctions, ridersByComponent };
  }

  for (const rider of riders) {
    const component = componentOf.get(cellKey(rider.cell));
    if (component !== undefined) ridersByComponent.set(component, (ridersByComponent.get(component) ?? 0) + 1);
    const node = nodes.get(cellKey(rider.cell))!;
    if (node.junctionId) {
      const junction = level.junctions.find((item) => item.id === node.junctionId)!;
      if (!activeJunctions.some((item) => item.id === junction.id)) activeJunctions.push(junction);
    }
  }

  const moving = new Map<string, Cell>(riders.map((rider) => [rider.id, rider.cell]));

  const choiceFor = (node: Node): "first" | "second" => (node.junctionId ? choices[node.junctionId] : "first");
  const targetFor = (rider: ConveyorUnit): Cell => targetOf(nodes.get(cellKey(rider.cell))!, choiceFor(nodes.get(cellKey(rider.cell))!), level);

  // 第一轮：收集全体申请，一次性裁决「硬停机」（撞墙、同格冲突、静态占位）。
  const applications = new Map<string, Cell>();
  for (const rider of riders) applications.set(rider.id, targetFor(rider));

  const targetOwners = new Map<string, string[]>();
  for (const [id, target] of applications) {
    const list = targetOwners.get(cellKey(target)) ?? [];
    list.push(id);
    targetOwners.set(cellKey(target), list);
  }

  const halt = (id: string, reason: StopCause["reason"], detail: string) => {
    if (moving.delete(id)) stopped.push({ unit: id, reason, detail });
  };

  for (const rider of riders) {
    const id = rider.id;
    const node = nodes.get(cellKey(rider.cell))!;
    const target = applications.get(id)!;
    if (!isWalkable(level, target)) {
      halt(id, "wall", `${labelOf(level, rider.cell)} 的箭头指向墙壁（${node.junctionId ? `${node.junctionId} 支路` : "固定箭头"}）`);
      continue;
    }
    if ((targetOwners.get(cellKey(target)) ?? []).length > 1) {
      halt(id, "collision", `与另一单位同时申请 ${labelOf(level, target)}`);
      continue;
    }
    const occupant = byCell.get(cellKey(target));
    if (occupant && occupant.id !== id && !nodes.has(cellKey(target))) {
      halt(id, "jammed", `目的格 ${labelOf(level, target)} 被不在回路上的单位占据`);
    }
  }

  // 第二轮：依赖解析。仍在 moving 中的单位，其目的格只可能是另一个骑手的起点。
  // 用可达性标记从「目的格无人占用（自由终点）」的单位出发沿反向依赖传播；
  // 未被标记到的单位处于纯循环（闭环整体轮换）或依赖了已停单位的链上。
  const dependency = new Map<string, string>(); // 单位 → 它所等待腾空的占用者
  for (const rider of riders) {
    if (!moving.has(rider.id)) continue;
    const occupant = byCell.get(cellKey(applications.get(rider.id)!));
    if (occupant && occupant.id !== rider.id) dependency.set(rider.id, occupant.id);
  }

  const canMove = new Set<string>();
  const queue: string[] = [];
  for (const rider of riders) {
    if (moving.has(rider.id) && !dependency.has(rider.id)) {
      canMove.add(rider.id);
      queue.push(rider.id);
    }
  }
  // 反向邻接：谁在等我腾空。
  const waiters = new Map<string, string[]>();
  for (const [id, waitsFor] of dependency) {
    const list = waiters.get(waitsFor) ?? [];
    list.push(id);
    waiters.set(waitsFor, list);
  }
  while (queue.length) {
    const id = queue.shift()!;
    for (const waiter of waiters.get(id) ?? []) {
      // 等待链上的每一环都已确认能移动，该单位才能腾空自己的格。
      if (moving.has(waiter) && !canMove.has(waiter)) {
        canMove.add(waiter);
        queue.push(waiter);
      }
    }
  }

  // 未标记单位：依赖了已停单位（链停），或处于无自由终点的纯循环（闭环整体轮换）。
  // 先沿依赖链分类：能走到已停单位的归为链停；只在彼此间成环的归为可移动。
  const classified = new Set<string>();
  for (const rider of riders) {
    if (!moving.has(rider.id) || canMove.has(rider.id) || classified.has(rider.id)) continue;
    // 收集从该单位出发的整条依赖路径。
    const path: string[] = [];
    let cursor: string = rider.id;
    let blockedBy: string | null = null;
    const localSeen = new Set<string>();
    while (true) {
      if (!moving.has(cursor)) { blockedBy = cursor; break; } // 走到已停单位
      if (canMove.has(cursor)) break; // 通向自由终点，整条路径都可移动
      if (localSeen.has(cursor)) break; // 成环
      localSeen.add(cursor);
      path.push(cursor);
      const next = dependency.get(cursor);
      if (!next) break; // 自由终点
      cursor = next;
    }
    if (blockedBy) {
      const blocker = riders.find((unit) => unit.id === blockedBy);
      const detail = blocker
        ? `依赖链中断：${labelOf(level, blocker.cell)} 未能腾空`
        : "依赖链中断：上游单位未能腾空";
      for (const id of path) {
        if (moving.has(id)) halt(id, "jammed", detail);
        classified.add(id);
      }
    } else {
      // 通向自由终点或纯循环：路径上仍在 moving 的单位全部允许移动。
      for (const id of path) {
        if (moving.has(id)) canMove.add(id);
        classified.add(id);
      }
    }
  }

  // 仍在 moving 集合中的单位全部合法移动（含闭环整体轮换）。
  for (const rider of riders) {
    if (moving.has(rider.id)) {
      const target = applications.get(rider.id)!;
      destinations.set(rider.id, target);
      moved.add(rider.id);
      crossed.set(rider.id, target);
    } else {
      destinations.set(rider.id, rider.cell);
    }
  }

  return { destinations, moved, crossed, stopped, activeJunctions, ridersByComponent };
}

function labelOf(level: Level, cell: Cell): string {
  const junction = level.junctions.find((item) => sameCell(item.cell, cell));
  if (junction) return `岔口 ${junction.id}`;
  return `格 (${cell.x + 1}, ${cell.y + 1})`;
}

/** 地图上所有箭头/岔口格（供 UI 渲染）。 */
export function conveyorCells(level: Level): { cell: Cell; direction: Direction | null; junction: Junction | null; arrow: ArrowTile | null }[] {
  const entries: { cell: Cell; direction: Direction | null; junction: Junction | null; arrow: ArrowTile | null }[] = [];
  for (const arrow of level.arrows) entries.push({ cell: arrow.cell, direction: arrow.direction, junction: null, arrow });
  for (const junction of level.junctions) entries.push({ cell: junction.cell, direction: null, junction, arrow: null });
  return entries;
}
