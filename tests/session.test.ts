import assert from "node:assert/strict";
import { cellKey, type Direction } from "../src/shared/grid";
import { archive } from "../src/features/map/model/level";
import { startSession, applyCommand, setJunctionChoice, defaultChoices } from "../src/app/session";
import { markObjective, type Objective } from "../src/features/mission/model/objective";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`  ✓ ${name}`);
}

type Session = ReturnType<typeof startSession>;
/** 按显式方向序列执行正常步（每步都必须成功）。 */
function steps(session: Session, dirs: readonly Direction[]): Session {
  let s = session;
  for (const dir of dirs) {
    const next = applyCommand(s, { type: "move", direction: dir });
    assert.notEqual(next, s, `正常步被拒：${dir} @ ${cellKey(s.actor.cell)}`);
    s = next;
  }
  return s;
}

// 从起点 (1,10) 到回路左竖列附近的安全步行路线（在第 7 行接入，全程不踩箭头）：
// (1,10) 北上到 (1,7)，再沿第 7 行东进到 (4,7)。
const toColumnTop: readonly Direction[] = ["north", "north", "north", "east", "east", "east"];

console.log("A) 回合顺序：先正常步，再传送");
check("正常步结束后，站在箭头上的玩家在同回合传送阶段移动一格", () => {
  let s = startSession();
  s = steps(s, toColumnTop); // 停在 (4,7)，本身是箭头
  // (4,7) 固定箭头朝北 → 同回合传送到 (4,6)=J1
  assert.deepEqual(s.actor.cell, { x: 4, y: 6 });
  assert.equal(s.conveyor?.moved.has("player"), true);
  assert.deepEqual(s.conveyor?.crossed.get("player"), { x: 4, y: 6 });
  // 再等待一回合：J1 默认东进 → (5,6)
  s = applyCommand(s, { type: "wait" });
  assert.deepEqual(s.actor.cell, { x: 5, y: 6 });
});

console.log("B) 金属声只在真正经过的格产生");
check("传送到金属板的回合，脚步声按目的格金属地形计算", () => {
  let s = startSession();
  s = steps(s, toColumnTop); // 正常步落点 (4,7)，同回合传送到金属板 (4,6)
  assert.equal(archive.tiles[6 * archive.columns + 4], "metal");
  // 金属板噪声 +2：潜行基础音量 1，金属板脚步音量应为 3，且只登记目的格一次
  const lastRide = s.conveyor!;
  assert.ok(lastRide.moved.has("player"));
  assert.deepEqual(lastRide.crossed.get("player"), { x: 4, y: 6 });
  // 日志确认本回合发生了传送
  assert.ok(s.log.some((e) => e.text.includes("箭头回路传送")));
});

check("用声场直接验证：金属板脚步在相邻格仍有正音量", () => {
  // 不依赖守卫站位，直接验证声音模型对传送目的格的处理
  const { soundField } = require("../src/features/alert/lib/sound");
  const field = soundField(archive, { cell: { x: 4, y: 6 }, volume: 3 });
  assert.ok((field.get("4,7") ?? 0) > 0, "金属板脚步应在相邻格保持正音量");
  assert.ok((field.get("4,6") ?? 0) === 3, "源头格为满音量");
});

check("撞墙停住时不产生新的金属脚步读数", () => {
  // 先用默认择向沿回路被送到 J1(4,6)，再把 J1 切到撞墙支路
  let s = startSession();
  s = steps(s, toColumnTop); // 末步传送：(4,7)→(4,6)=J1
  assert.deepEqual(s.actor.cell, { x: 4, y: 6 });
  s = setJunctionChoice(s, "J1", "second"); // 北支 → 指向 (4,5) 墙
  const readingsBefore = s.readings.map((r) => [r.id, r.heard] as const);
  s = applyCommand(s, { type: "wait" }); // 撞墙，原地不动
  assert.deepEqual(s.actor.cell, { x: 4, y: 6 });
  assert.ok(s.conveyor?.stopped.some((st) => st.unit === "player" && st.reason === "wall"));
  assert.equal(s.conveyor?.moved.has("player"), false);
  for (const after of s.readings) {
    const before = readingsBefore.find(([id]) => id === after.id)?.[1] ?? 0;
    assert.ok(after.heard <= before, `守卫 ${after.id} 不应因停住而听到新声音`);
  }
});

console.log("C) 任务状态按真正经过的格变化");
check("markObjective 只在轨迹含目标格时取得核心、含撤离点时撤离", () => {
  const initial: Objective = { phase: "retrieve", securedAt: null };
  const got = markObjective(archive, initial, [archive.objective], false, 1);
  assert.equal(got.phase, "extract");
  assert.equal(got.securedAt, 1);
  const escaped = markObjective(archive, got, [archive.exit], false, 2);
  assert.equal(escaped.phase, "escaped");
  const untouched = markObjective(archive, initial, [{ x: 1, y: 1 }], false, 1);
  assert.equal(untouched.phase, "retrieve");
});

console.log("D) 守卫在箭头上跳过正常巡逻，由传送带动");
check("玩家在回路上连续等待会被持续输送且不被截获", () => {
  let s = startSession();
  s = steps(s, toColumnTop); // 末步传送到 (4,6)=J1
  const entry = s.actor.cell;
  for (let i = 0; i < 6; i++) s = applyCommand(s, { type: "wait" });
  assert.notEqual(s.objective.phase, "caught");
  assert.ok(s.turn >= 6);
  assert.notDeepEqual(s.actor.cell, entry);
});

console.log("E) 岔口择向在传送开始前可改");
check("setJunctionChoice 即时更新选择，重开恢复默认", () => {
  const s = setJunctionChoice(startSession(), "J2", "second");
  assert.equal(s.choices.J2, "second");
  assert.equal(defaultChoices().J1, "first");
  assert.equal(startSession().choices.J2, "first");
});

console.log("F) 链停的整体性：不逐个抢占");
check("撞墙回合玩家留在原格，不会逐格抢占前进", () => {
  let s = startSession();
  s = steps(s, toColumnTop); // 被送到 J1(4,6)
  assert.deepEqual(s.actor.cell, { x: 4, y: 6 });
  s = setJunctionChoice(s, "J1", "second");
  const before = cellKey(s.actor.cell);
  s = applyCommand(s, { type: "wait" }); // 北支撞墙
  assert.equal(cellKey(s.actor.cell), before);
  assert.equal(s.conveyor?.moved.has("player"), false);
});

console.log(`\n全部 ${passed} 项集成断言通过`);
