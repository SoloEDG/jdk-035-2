import type { Cell, Direction } from "@/shared/grid";
import { addCell, cellKey } from "@/shared/grid";
import type { ArrowTile, Junction, Level, Terrain } from "@/shared/world";
import { isWalkable } from "../lib/layout";

const blueprint = [
  "##################",
  "#.....#..........#",
  "#.SS..#..MMM.....#",
  "#.SS.....MMM..T..#",
  "#.....##.....#...#",
  "###M####.....#...#",
  "#...M....###.....#",
  "#...M....#....SS.#",
  "#...MMM..#....SS.#",
  "#..#.........#...#",
  "#P.####.~~~..#..E#",
  "##################"
];

const terrainByCode: Record<string, Terrain> = {
  "#": "wall", "S": "shelf", "M": "metal", "~": "mat"
};

function findMarker(code: string): Cell {
  for (const [y, row] of blueprint.entries()) {
    const x = row.indexOf(code);
    if (x >= 0) return { x, y };
  }
  throw new Error(`Missing map marker: ${code}`);
}

const columns = blueprint[0].length;
if (blueprint.some((row) => row.length !== columns)) throw new Error("Map rows must have equal widths");

const tiles = blueprint.flatMap((row) => Array.from(row, (code) => terrainByCode[code] ?? "floor"));
const draft: Level = {
  name: "",
  columns,
  rows: blueprint.length,
  tiles,
  start: { x: 0, y: 0 },
  objective: { x: 0, y: 0 },
  exit: { x: 0, y: 0 },
  routes: [],
  arrows: [],
  junctions: []
};

const directionVector: Record<Direction, Cell> = {
  north: { x: 0, y: -1 },
  east: { x: 1, y: 0 },
  south: { x: 0, y: 1 },
  west: { x: -1, y: 0 }
};

/**
 * 两个岔口（传送开始前择向），坐标同时从固定箭头清单中剔除：
 * J1(4,6) 选项二把单位推向封死端，演示撞墙链停；
 * J2(12,4) 选项二进入档案岗 B 的巡查区，选项一沿回路撤离。
 */
const junctionDefs: readonly Junction[] = [
  {
    id: "J1",
    cell: { x: 4, y: 6 },
    options: {
      first: { direction: "east", label: "东进（沿回路）" },
      second: { direction: "north", label: "北支（封死端）" }
    }
  },
  {
    id: "J2",
    cell: { x: 12, y: 4 },
    options: {
      first: { direction: "south", label: "南下（沿回路）" },
      second: { direction: "north", label: "北支（巡查区）" }
    }
  }
];

/**
 * 箭头回路：一条闭合环（可整体轮换），两个岔口格不在此列。
 * 左竖列穿过金属板带 (4,6)-(4,8)，右竖列贴近档案架区，
 * 底部沿第 9 行软垫北侧闭合。
 */
const arrowPaths: readonly ArrowTile[] = [
  // 左竖列：自下而上，(4,6) 为 J1
  { cell: { x: 4, y: 9 }, direction: "north" },
  { cell: { x: 4, y: 8 }, direction: "north" },
  { cell: { x: 4, y: 7 }, direction: "north" },
  // 中段第 6 行东进
  { cell: { x: 5, y: 6 }, direction: "east" },
  { cell: { x: 6, y: 6 }, direction: "east" },
  { cell: { x: 7, y: 6 }, direction: "east" },
  { cell: { x: 8, y: 6 }, direction: "north" },
  { cell: { x: 8, y: 5 }, direction: "north" },
  { cell: { x: 8, y: 4 }, direction: "east" },
  { cell: { x: 9, y: 4 }, direction: "east" },
  { cell: { x: 10, y: 4 }, direction: "east" },
  { cell: { x: 11, y: 4 }, direction: "east" },
  // (12,4) 为 J2
  { cell: { x: 12, y: 5 }, direction: "south" },
  { cell: { x: 12, y: 6 }, direction: "south" },
  { cell: { x: 12, y: 7 }, direction: "south" },
  { cell: { x: 12, y: 8 }, direction: "south" },
  { cell: { x: 12, y: 9 }, direction: "west" },
  { cell: { x: 11, y: 9 }, direction: "west" },
  { cell: { x: 10, y: 9 }, direction: "west" },
  { cell: { x: 9, y: 9 }, direction: "west" },
  { cell: { x: 8, y: 9 }, direction: "west" },
  { cell: { x: 7, y: 9 }, direction: "west" },
  { cell: { x: 6, y: 9 }, direction: "west" },
  { cell: { x: 5, y: 9 }, direction: "west" }
];

// 启动期校验：箭头/岔口本身必须可行走；箭头去向与岔口「沿回路」选项必须可行走，
// 岔口支路允许指向墙（撞墙链停是合法结果），但不能越界。
for (const arrow of arrowPaths) {
  if (!isWalkable(draft, arrow.cell)) throw new Error(`Arrow on blocked cell: ${cellKey(arrow.cell)}`);
  const target = addCell(arrow.cell, directionVector[arrow.direction]);
  if (!isWalkable(draft, target)) throw new Error(`Arrow at ${cellKey(arrow.cell)} points into a wall`);
}
const junctionKeys = new Set(junctionDefs.map((junction) => cellKey(junction.cell)));
for (const junction of junctionDefs) {
  if (!isWalkable(draft, junction.cell)) throw new Error(`Junction on blocked cell: ${junction.id}`);
  for (const [kind, option] of Object.entries(junction.options) as [string, { direction: Direction }][]) {
    const target = addCell(junction.cell, directionVector[option.direction]);
    const inBounds = target.x >= 0 && target.y >= 0 && target.x < columns && target.y < blueprint.length;
    if (!inBounds) throw new Error(`Junction ${junction.id} option ${kind} leaves the map`);
    if (kind === "first" && !isWalkable(draft, target)) {
      throw new Error(`Junction ${junction.id} loop option must stay walkable`);
    }
  }
}
for (const arrow of arrowPaths) {
  if (junctionKeys.has(cellKey(arrow.cell))) throw new Error(`Arrow overlaps junction: ${cellKey(arrow.cell)}`);
}

export const archive: Level = {
  name: "静默档案馆",
  columns,
  rows: blueprint.length,
  tiles,
  start: findMarker("P"),
  objective: findMarker("T"),
  exit: findMarker("E"),
  routes: [
    { id: "A", label: "回廊岗", facing: "east", points: [{ x: 7, y: 6 }, { x: 8, y: 6 }, { x: 8, y: 8 }, { x: 5, y: 8 }, { x: 5, y: 6 }] },
    { id: "B", label: "档案岗", facing: "east", points: [{ x: 9, y: 2 }, { x: 13, y: 2 }, { x: 13, y: 3 }, { x: 9, y: 3 }] }
  ],
  arrows: arrowPaths,
  junctions: junctionDefs
};
