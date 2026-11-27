import assert from "node:assert/strict";
import { cellKey } from "../src/shared/grid";
import type { JunctionChoices, Level } from "../src/shared/world";
import { archive } from "../src/features/map/model/level";
import { arrowDirectionAt, connectedComponents, resolveConveyor, type ConveyorUnit } from "../src/features/conveyor/model/network";
import { enumerateJunctionOutcomes } from "../src/features/conveyor/model/enumerate";
const choices: JunctionChoices = Object.fromEntries(archive.junctions.map((j) => [j.id, "first" as const]));
let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`  ✓ ${name}`);
}

const unit = (id: string, x: number, y: number): ConveyorUnit => ({ id, cell: { x, y } });
const pos = (id: string, result: ReturnType<typeof resolveConveyor>) => result.destinations.get(id)!;

console.log("1) 回路结构");
check("全部箭头与岔口连成一个连通部件（闭环可整体轮换）", () => {
  const parts = connectedComponents(archive);
  assert.equal(parts.length, 1);
  assert.equal(parts[0].length, archive.arrows.length + archive.junctions.length);
});

console.log("2) 闭环整体轮换");
check("竖列两骑手同时各进一步（依赖链腾空）", () => {
  const result = resolveConveyor(archive, [unit("player", 4, 9), unit("A", 4, 8)], choices);
  assert.equal(result.moved.size, 2);
  assert.deepEqual(pos("player", result), { x: 4, y: 8 });
  assert.deepEqual(pos("A", result), { x: 4, y: 7 });
  assert.equal(result.stopped.length, 0);
});

check("沿环满布骑手时整体轮换、无同格冲突", () => {
  const part = connectedComponents(archive)[0];
  const units = part.slice(0, 8).map((cell, i) => unit(`U${i}`, cell.x, cell.y));
  const result = resolveConveyor(archive, units, choices);
  assert.equal(result.moved.size, units.length, "所有骑手都应移动");
  const ends = [...result.destinations.values()].map((c) => cellKey(c));
  assert.equal(new Set(ends).size, ends.length, "终点互不相同");
});

check("真实闭环被骑手完全占满时整体轮换一格", () => {
  const part = connectedComponents(archive)[0];
  const units = part.map((cell, i) => unit(`U${i}`, cell.x, cell.y));
  const result = resolveConveyor(archive, units, choices);
  assert.equal(result.moved.size, part.length, "满环应整体轮换，无人被卡住");
  assert.equal(result.stopped.length, 0);
  const ends = [...result.destinations.values()].map((c) => cellKey(c));
  assert.equal(new Set(ends).size, ends.length, "轮换后仍一一对应");
});

check("合成纯闭环（无岔口）满员时整体轮换", () => {
  const ring: Level = {
    name: "", columns: 8, rows: 4,
    tiles: Array(32).fill("floor"),
    start: { x: 0, y: 0 }, objective: { x: 0, y: 0 }, exit: { x: 0, y: 0 }, routes: [],
    arrows: [
      { cell: { x: 5, y: 1 }, direction: "east" }, { cell: { x: 6, y: 1 }, direction: "south" },
      { cell: { x: 6, y: 2 }, direction: "west" }, { cell: { x: 5, y: 2 }, direction: "north" }
    ],
    junctions: []
  };
  const cells = [{ x: 5, y: 1 }, { x: 6, y: 1 }, { x: 6, y: 2 }, { x: 5, y: 2 }];
  const units = cells.map((c, i) => unit(`U${i}`, c.x, c.y));
  const result = resolveConveyor(ring, units, {});
  assert.equal(result.moved.size, 4);
  assert.deepEqual(result.destinations.get("U0"), { x: 6, y: 1 });
});

check("满环中一环撞墙，沿箭头依赖它的下游单位全部链停", () => {
  // 真实地图：J1(4,6) 切到北支撞墙，(4,7)、(4,8) 朝北依次依赖前者腾空。
  const jam: JunctionChoices = { ...choices, J1: "second" };
  const units = [unit("U0", 4, 6), unit("U1", 4, 7), unit("U2", 4, 8), unit("U3", 4, 9)];
  const result = resolveConveyor(archive, units, jam);
  assert.equal(result.moved.size, 0);
  assert.equal(result.stopped.length, 4);
  assert.equal(result.stopped.find((s) => s.unit === "U0")!.reason, "wall");
  assert.ok(result.stopped.filter((s) => s.reason === "jammed").length === 3);
});

console.log("3) 撞墙 → 依赖链整体停住（不逐个抢占）");
check("J1 北支撞墙，跟在后面的骑手一同卡住", () => {
  const jam: JunctionChoices = { ...choices, J1: "second" };
  // J1 在 (4,6) 指向北；(4,7) 的固定箭头也指向北 → 依赖 J1 腾空
  const result = resolveConveyor(archive, [unit("player", 4, 6), unit("A", 4, 7)], jam);
  assert.equal(result.moved.size, 0);
  assert.equal(result.stopped.length, 2);
  assert.deepEqual(result.stopped.map((s) => s.unit).sort(), ["A", "player"]);
  assert.equal(result.stopped.find((s) => s.unit === "player")!.reason, "wall");
  assert.equal(result.stopped.find((s) => s.unit === "A")!.reason, "jammed");
  // 未移动者终点仍是原格
  assert.deepEqual(pos("player", result), { x: 4, y: 6 });
  assert.deepEqual(pos("A", result), { x: 4, y: 7 });
});

check("三人竖列链头撞墙时，整条链三人全部留在原位", () => {
  // 真实可行走竖列 (1,6)→(1,7)→(1,8)，链头 (1,6) 朝北指向 (1,5) 墙
  const blocked: Level = {
    ...archive,
    arrows: [
      { cell: { x: 1, y: 8 }, direction: "north" },
      { cell: { x: 1, y: 7 }, direction: "north" },
      { cell: { x: 1, y: 6 }, direction: "north" }
    ],
    junctions: []
  };
  const result = resolveConveyor(blocked, [unit("U0", 1, 8), unit("U1", 1, 7), unit("U2", 1, 6)], {});
  assert.equal(result.moved.size, 0, "三人全部停住");
  assert.equal(result.stopped.length, 3);
  assert.equal(result.stopped.find((s) => s.unit === "U2")!.reason, "wall");
  assert.equal(result.stopped.filter((s) => s.reason === "jammed").length, 2);
  assert.deepEqual(pos("U0", result), { x: 1, y: 8 });
  assert.deepEqual(pos("U1", result), { x: 1, y: 7 });
  assert.deepEqual(pos("U2", result), { x: 1, y: 6 });
});

console.log("4) 两个角色申请同一格 → 双方都停");
check("对向同格冲突，两位骑手均被驳回", () => {
  // (9,9) 朝东 →(10,9)，(11,9) 朝西 →(10,9)：双方申请同一格
  const synthetic: Level = {
    ...archive,
    arrows: [
      { cell: { x: 9, y: 9 }, direction: "east" },
      { cell: { x: 11, y: 9 }, direction: "west" }
    ],
    junctions: []
  };
  const result = resolveConveyor(synthetic, [unit("player", 9, 9), unit("A", 11, 9)], {});
  assert.equal(result.moved.size, 0);
  assert.equal(result.stopped.length, 2);
  assert.ok(result.stopped.every((s) => s.reason === "collision"));
});

console.log("5) 离开箭头 → 整个相连部分重新判断");
check("骑手离开后回路变空，不再发生传送", () => {
  const before = resolveConveyor(archive, [unit("player", 4, 9)], choices);
  assert.equal(before.moved.size, 1);
  // 玩家正常步走到非回路格 (3,9)
  const after = resolveConveyor(archive, [unit("player", 3, 9)], choices);
  assert.equal(after.moved.size, 0);
  assert.equal(after.stopped.length, 0);
  assert.equal(after.destinations.size, 0);
});

check("链头骑手离开，原被堵链路恢复整体轮换", () => {
  const jam: JunctionChoices = { ...choices, J1: "second" };
  // 先前 (4,7) 因依赖 J1 而停；J1 上的人离开后，(4,7) 应恢复移动
  const freed = resolveConveyor(archive, [unit("A", 4, 7), unit("B", 4, 8)], jam);
  assert.deepEqual(freed.moved, new Set(["A", "B"]));
  assert.deepEqual(pos("A", freed), { x: 4, y: 6 });
  assert.deepEqual(pos("B", freed), { x: 4, y: 7 });
});

console.log("6) 岔口枚举：最大合法传送数与携芯撤离标记");
check("J1、J2 同时被占用时枚举 4 种组合并去重排序", () => {
  const units = [unit("player", 4, 6), unit("A", 12, 4)];
  const enumeration = enumerateJunctionOutcomes(archive, units, [], choices, true);
  assert.deepEqual(enumeration.activeJunctions.sort(), ["J1", "J2"]);
  assert.ok(enumeration.outcomes.length >= 2 && enumeration.outcomes.length <= 4);
  // 结果按传送人数降序
  const counts = enumeration.outcomes.map((o) => o.transported);
  assert.deepEqual(counts, [...counts].sort((a, b) => b - a));
  assert.equal(enumeration.maximum, Math.max(...counts));
});

check("J1 撞墙组合传送人数低于沿回路组合", () => {
  const units = [unit("player", 4, 6), unit("A", 4, 7)];
  const enumeration = enumerateJunctionOutcomes(archive, units, [], choices, true);
  const loopFirst = enumeration.outcomes.find((o) => o.choices.J1 === "first")!;
  const loopSecond = enumeration.outcomes.find((o) => o.choices.J1 === "second")!;
  assert.ok(loopFirst.transported > loopSecond.transported);
  assert.equal(loopSecond.transported, 0);
});

check("携芯玩家传送到巡查区外时 extractionMoves 命中", () => {
  // (4,9) 不在任何守卫路线/视野内；玩家从 (4,9) 传到 (4,8)
  const units = [unit("player", 4, 9)];
  const enumeration = enumerateJunctionOutcomes(archive, units, [], choices, true);
  assert.ok(enumeration.maximum >= 1);
  assert.ok(enumeration.extractionMoves.length >= 1);
  assert.ok(enumeration.extractionMoves.every((o) => o.carriesCoreOutOfPatrol));
});

check("未携芯时不标注撤离走法", () => {
  const units = [unit("player", 4, 9)];
  const enumeration = enumerateJunctionOutcomes(archive, units, [], choices, false);
  assert.equal(enumeration.extractionMoves.length, 0);
});

console.log("7) 传送只按真正经过的格（目的格）生效");
check("骑手只登记目的格到 crossed，不登记沿途格", () => {
  const result = resolveConveyor(archive, [unit("player", 4, 9)], choices);
  assert.deepEqual([...result.crossed.values()], [{ x: 4, y: 8 }]);
});

check("停住的骑手不产生 crossed 记录", () => {
  const jam: JunctionChoices = { ...choices, J1: "second" };
  const result = resolveConveyor(archive, [unit("player", 4, 6)], jam);
  assert.equal(result.crossed.size, 0);
});

console.log("8) 岔口指向查询");
check("arrowDirectionAt 对固定箭头、岔口、普通格分别返回", () => {
  assert.equal(arrowDirectionAt(archive, { x: 4, y: 9 }, choices), "north");
  assert.equal(arrowDirectionAt(archive, { x: 4, y: 6 }, choices), "east");
  assert.equal(arrowDirectionAt(archive, { x: 4, y: 6 }, { ...choices, J1: "second" }), "north");
  assert.equal(arrowDirectionAt(archive, { x: 1, y: 1 }, choices), null);
});

console.log(`\n全部 ${passed} 项断言通过`);
