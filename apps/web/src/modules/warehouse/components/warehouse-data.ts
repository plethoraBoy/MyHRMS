/** Static operations data for the warehouse floor dashboard. */

export type DeviceState = "available" | "employed";
export type RowStatus = "ok" | "error" | "cancel";
export type Floor = "1" | "2";

export interface DeviceRow {
  platform: string;
  serial: string;
  weight: string;
  status: RowStatus;
  statusLabel: string;
}

export interface WarehouseDevice {
  id: string;
  name: string;
  state: DeviceState;
  battery: number;
  rows: DeviceRow[];
}

export const OPERATIONS: WarehouseDevice[] = [
  {
    id: "NR52561",
    name: "Hauilx",
    state: "available",
    battery: 72,
    rows: [
      { platform: "FA", serial: "№542511", weight: "120Kg", status: "ok", statusLabel: "66%" },
      { platform: "A", serial: "№674314", weight: "320Kg", status: "ok", statusLabel: "66%" },
      { platform: "BF", serial: "№753215", weight: "54Kg", status: "error", statusLabel: "Error" },
    ],
  },
  {
    id: "NR98645",
    name: "Hauilx",
    state: "employed",
    battery: 34,
    rows: [
      { platform: "FA", serial: "№984532", weight: "244Kg", status: "cancel", statusLabel: "Cancel" },
      { platform: "MS", serial: "№745888", weight: "20Kg", status: "ok", statusLabel: "66%" },
    ],
  },
  {
    id: "NR57215",
    name: "Hauilx",
    state: "available",
    battery: 61,
    rows: [
      { platform: "A", serial: "№311204", weight: "96Kg", status: "ok", statusLabel: "66%" },
      { platform: "BF", serial: "№120975", weight: "48Kg", status: "ok", statusLabel: "66%" },
    ],
  },
  {
    id: "NR28941",
    name: "Hauilx",
    state: "employed",
    battery: 18,
    rows: [
      { platform: "MS", serial: "№608412", weight: "32Kg", status: "error", statusLabel: "Error" },
      { platform: "FA", serial: "№228670", weight: "180Kg", status: "cancel", statusLabel: "Cancel" },
    ],
  },
];

/** Header counters per floor. */
export const FLOOR_STATS: Record<Floor, { robots: number; associates: number; throughput: number }> = {
  "1": { robots: 72, associates: 30, throughput: 345 },
  "2": { robots: 64, associates: 22, throughput: 298 },
};

/** Sparkline bar heights (percent of the mini chart height). */
export const ROBOT_BARS = [18, 12, 26, 20, 34, 16, 30, 24, 42, 28, 38, 22, 48, 34, 44, 30, 52, 38];
export const ASSOCIATE_BARS = [14, 20, 12, 28, 18, 32, 22, 38, 26, 34, 18, 42, 30, 46, 24, 40, 32, 50];
export const THROUGHPUT_BARS = [22, 14, 30, 18, 36, 24, 16, 40, 26, 34, 20, 44, 28, 38, 18, 46, 30, 42];

/** Warehouse workload card: uploads per interval. */
export const WORKLOAD_BARS = [
  22, 34, 18, 26, 44, 30, 38, 20, 32, 48, 36, 24, 42, 28, 52, 40, 30, 46, 34, 22, 44, 38, 26, 50, 36, 42, 30, 48,
];

/** Daily picked orders card: orders per interval (thousands). */
export const PICKED_ORDER_POINTS = [
  12, 10, 14, 11, 16, 13, 18, 15, 12, 20, 17, 22, 19, 26, 21, 30, 24, 34, 28, 40, 33, 38, 29, 32, 26, 24, 22, 20,
];
