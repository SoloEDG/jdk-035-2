import type { Cell, Direction } from "./grid";

export type Terrain = "floor" | "wall" | "shelf" | "metal" | "mat";

export interface GuardRoute {
  readonly id: string;
  readonly label: string;
  readonly facing: Direction;
  readonly points: readonly Cell[];
}

/** 岔口的两个可选去向（传送开始前择向）。 */
export interface Junction {
  readonly id: string;
  readonly cell: Cell;
  readonly options: Readonly<Record<"first" | "second", { readonly direction: Direction; readonly label: string }>>;
}

/** 地图上的箭头地板；direction 为固定箭头，岔口格在 junctions 中单独定义。 */
export interface ArrowTile {
  readonly cell: Cell;
  readonly direction: Direction;
}

export interface Level {
  readonly name: string;
  readonly columns: number;
  readonly rows: number;
  readonly tiles: readonly Terrain[];
  readonly start: Cell;
  readonly objective: Cell;
  readonly exit: Cell;
  readonly routes: readonly GuardRoute[];
  readonly arrows: readonly ArrowTile[];
  readonly junctions: readonly Junction[];
}

/** 每个岔口当前选定的选项（可在回合间或待命阶段调整）。 */
export type JunctionChoices = Readonly<Record<string, "first" | "second">>;

/** 传送阶段某个单位的一次位移。 */
export interface ConveyorRide {
  readonly unit: "player" | string;
  readonly from: Cell;
  readonly to: Cell;
  /** 真正经过的格（仅含目的格，用于金属声与任务判定）。 */
  readonly crossed: readonly Cell[];
  readonly blocked: boolean;
}

export type Stance = "crouch" | "walk" | "dash";
export type Command = { type: "move"; direction: Direction } | { type: "wait" };
export type GuardMode = "patrol" | "investigate" | "search" | "return";

export interface Clue {
  readonly cell: Cell;
  readonly source: "sight" | "sound";
}

export interface Footstep {
  readonly cell: Cell;
  readonly volume: number;
}

export interface GuardPerception {
  readonly id: string;
  readonly points: number;
  readonly sawPlayer: boolean;
  readonly heard: number;
  readonly clue: Clue | null;
}

export type MissionPhase = "retrieve" | "extract" | "escaped" | "caught";

export interface RunEvent {
  readonly turn: number;
  readonly tone: "neutral" | "alert" | "objective";
  readonly text: string;
}
