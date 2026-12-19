"use client";

import { useId, useState } from "react";

import { RiGridLine } from "@/lib/icons";
import { Button } from "@workspace/ui/components/base/buttons/button";
import { cx } from "@workspace/ui/utils/cx";

import type { Floor } from "./warehouse-data";
import { RiAddLine, RiSubtractLine } from "./warehouse-icons";

interface Tile {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Scene {
  panels: Tile[];
  racks: Tile[];
  shelves: Tile[];
}

/**
 * Floor-plan coordinates in a 1440 × 640 user space, matching the reference
 * composition: solar-panel blocks across the top, storage racks low-centre,
 * shelving on the right, route lines weaving between them.
 */
const SCENES: Record<Floor, Scene> = {
  "1": {
    panels: [
      { x: 330, y: 32, w: 130, h: 150 },
      { x: 662, y: 28, w: 162, h: 104 },
      { x: 1008, y: 26, w: 136, h: 104 },
      { x: 1363, y: 24, w: 96, h: 104 },
    ],
    racks: [
      ...Array.from({ length: 6 }, (_, index) => ({ x: 316 + index * 18, y: 286, w: 14, h: 40 })),
      { x: 543, y: 333, w: 34, h: 38 },
      { x: 581, y: 333, w: 34, h: 38 },
      { x: 619, y: 333, w: 34, h: 38 },
      { x: 897, y: 349, w: 36, h: 64 },
      { x: 1181, y: 352, w: 38, h: 38 },
    ],
    shelves: [
      { x: 872, y: 38, w: 44, h: 62 },
      { x: 1044, y: 44, w: 42, h: 80 },
      { x: 1044, y: 352, w: 68, h: 38 },
      { x: 1044, y: 394, w: 68, h: 26 },
    ],
  },
  "2": {
    panels: [
      { x: 356, y: 40, w: 140, h: 96 },
      { x: 676, y: 30, w: 132, h: 104 },
      { x: 950, y: 40, w: 156, h: 96 },
      { x: 1310, y: 28, w: 120, h: 104 },
    ],
    racks: [
      ...Array.from({ length: 4 }, (_, index) => ({ x: 364 + index * 22, y: 282, w: 16, h: 38 })),
      { x: 560, y: 320, w: 38, h: 38 },
      { x: 612, y: 320, w: 38, h: 38 },
      { x: 790, y: 372, w: 36, h: 36 },
      { x: 900, y: 336, w: 38, h: 38 },
      { x: 1140, y: 344, w: 38, h: 38 },
    ],
    shelves: [
      { x: 820, y: 40, w: 44, h: 60 },
      { x: 1080, y: 46, w: 42, h: 78 },
      { x: 960, y: 368, w: 68, h: 38 },
      { x: 960, y: 410, w: 68, h: 26 },
    ],
  },
};

const GREEN_ROUTES = [
  "M 428 118 H 662",
  "M 428 118 V 250 H 372 V 286",
  "M 745 122 V 210 H 600 V 333",
  "M 825 120 H 1008",
  "M 940 122 V 210 H 940 V 349",
  "M 600 210 H 940",
  "M 372 250 H 600",
  "M 940 210 H 1080 V 352",
  "M 1080 100 V 210",
  "M 372 326 H 543",
  "M 657 371 V 430 H 897",
];

const RED_ROUTES = [
  "M 1080 58 V 100",
  "M 1080 100 H 1140 V 150 H 1280",
  "M 1280 150 V 260 H 1240 V 352",
  "M 460 212 H 525",
  "M 1200 58 H 1110 V 100",
];

const JUNCTIONS = [
  [428, 118],
  [662, 118],
  [745, 122],
  [1008, 120],
  [600, 210],
  [940, 210],
  [1080, 210],
  [372, 250],
  [940, 349],
  [1080, 352],
  [1280, 150],
  [1240, 352],
  [525, 212],
] as const;

function DroneGlyph({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 30" className={className} aria-hidden>
      <rect x="1" y="6" width="62" height="22" rx="6" fill="var(--color-warehouse-rack)" />
      <rect x="7" y="10" width="24" height="14" rx="3" fill="var(--color-warehouse-rack-deep)" />
      <rect x="36" y="10" width="16" height="5" rx="2" fill="var(--color-text-white)" fillOpacity="0.55" />
      <circle cx="46" cy="22" r="2.6" fill="var(--color-text-white)" fillOpacity="0.7" />
      <path d="M13 6 V2 H22" fill="none" stroke="var(--color-warehouse-rack)" strokeWidth="2" strokeLinecap="round" />
      <rect x="20" y="0.5" width="4" height="3" rx="1" fill="var(--color-warehouse-rack-deep)" />
    </svg>
  );
}

function MiniBattery({ value }: { value: number }) {
  return (
    <div className="mt-1.5">
      <div className="flex items-center justify-between text-caption-2-regular text-text-tertiary">
        <span>Battery life</span>
        <span className="text-text-secondary tabular-nums">{value}%</span>
      </div>
      <div className="mt-1 h-1 overflow-hidden rounded-full bg-chart-track">
        <div className="h-full rounded-full bg-warehouse-route" style={{ width: `${value}%` }} />
      </div>
    </div>
  );
}

function MapDevice({
  label,
  battery,
  className,
  preview,
  children,
}: {
  label: string;
  battery: number;
  className?: string;
  preview: "card" | "mini";
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(preview === "card");
  const [docked, setDocked] = useState(true);
  return (
    <div className={cx("group absolute z-20", className)}>
      <button
        type="button"
        aria-label={`${label}, available, battery ${battery}%`}
        aria-expanded={preview === "card" ? open : undefined}
        onClick={() => preview === "card" && setOpen((value) => !value)}
        className="block rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring"
      >
        {children}
      </button>

      {preview === "mini" && (
        <div className="pointer-events-none absolute -top-2 left-14 z-30 hidden w-[150px] rounded-xl border border-border-button-default bg-background-primary-default p-2.5 shadow-dropdown group-focus-within:block group-hover:block">
          <p className="truncate text-caption-1-semibold text-text-primary">{label}</p>
          <p className="flex items-center gap-1 text-caption-2-regular text-text-tertiary">
            <span aria-hidden className="size-1.5 rounded-full bg-warehouse-route" />
            Available
          </p>
          <MiniBattery value={battery} />
        </div>
      )}

      {preview === "card" && open && (
        <div className="absolute -top-6 left-14 z-30 w-[186px] rounded-2xl border border-border-button-default bg-background-primary-default p-3 shadow-dropdown">
          <p className="truncate text-caption-1-semibold text-text-primary">{label}</p>
          <p className="flex items-center gap-1 text-caption-2-regular text-text-tertiary">
            <span aria-hidden className="size-1.5 rounded-full bg-warehouse-route" />
            Available
          </p>
          <MiniBattery value={battery} />
          <Button
            variant="secondary"
            size="xs"
            className="mt-2 w-full"
            onClick={() => setDocked((value) => !value)}
          >
            {docked ? "On the base" : "On mission"}
          </Button>
        </div>
      )}
    </div>
  );
}

export function WarehouseFloorMap({ floor, className }: { floor: Floor; className?: string }) {
  const rawId = useId();
  const prefix = `wh${rawId.replace(/[^a-zA-Z0-9]/g, "")}`;
  const id = (name: string) => `${prefix}-${name}`;
  const scene = SCENES[floor];
  const [zoom, setZoom] = useState(1);
  const clamp = (value: number) => Math.min(1.3, Math.max(0.8, Number(value.toFixed(2))));

  return (
    <div className={cx("relative overflow-hidden", className)}>
      <div
        className="absolute inset-0 origin-center transition-transform duration-300 ease-out motion-reduce:transition-none"
        style={{ transform: `scale(${zoom})` }}
      >
        <svg
          viewBox="0 0 1440 640"
          preserveAspectRatio="none"
          className="absolute inset-0 size-full"
          aria-hidden
        >
          <defs>
            <pattern id={id("panel")} width="12" height="12" patternUnits="userSpaceOnUse">
              <rect width="12" height="12" fill="var(--color-warehouse-panel)" />
              <path d="M 12 0 H 0 V 12" fill="none" stroke="white" strokeOpacity="0.45" strokeWidth="1" />
            </pattern>
            <pattern id={id("rack")} width="5.5" height="5.5" patternUnits="userSpaceOnUse">
              <rect width="5.5" height="5.5" fill="var(--color-warehouse-rack)" />
              <path
                d="M 5.5 0 H 0 V 5.5"
                fill="none"
                stroke="var(--color-warehouse-rack-deep)"
                strokeWidth="1"
              />
            </pattern>
            <pattern id={id("shelf")} width="7" height="7" patternUnits="userSpaceOnUse">
              <rect width="7" height="7" fill="var(--color-warehouse-shelf)" />
              <path
                d="M 7 0 H 0 V 7"
                fill="none"
                stroke="var(--color-warehouse-shelf-line)"
                strokeOpacity="0.7"
                strokeWidth="1"
              />
            </pattern>
          </defs>

          {/* Route lines */}
          <g fill="none" strokeLinecap="round" strokeLinejoin="round">
            {GREEN_ROUTES.map((d) => (
              <path key={d} d={d} stroke="var(--color-warehouse-route)" strokeWidth="1.6" />
            ))}
            {RED_ROUTES.map((d) => (
              <path key={d} d={d} stroke="var(--color-warehouse-route-error)" strokeWidth="1.6" />
            ))}
          </g>
          {JUNCTIONS.map(([x, y]) => (
            <rect
              key={`${x}-${y}`}
              x={x - 4}
              y={y - 4}
              width="8"
              height="8"
              rx="1"
              fill="var(--color-background-primary-default)"
              stroke="var(--color-warehouse-route)"
              strokeWidth="1.4"
            />
          ))}

          {/* Location pin */}
          <g transform="translate(516 190)">
            <path
              d="M 9 0 A 9 9 0 0 1 18 9 C 18 15 9 24 9 24 C 9 24 0 15 0 9 A 9 9 0 0 1 9 0 Z"
              fill="var(--color-warehouse-route-error)"
              fillOpacity="0.9"
            />
            <circle cx="9" cy="9" r="3" fill="var(--color-background-primary-default)" />
          </g>

          {/* Solar panel blocks */}
          {scene.panels.map((tile) => (
            <rect
              key={`p-${tile.x}-${tile.y}`}
              x={tile.x}
              y={tile.y}
              width={tile.w}
              height={tile.h}
              rx="3"
              fill={`url(#${id("panel")})`}
             
            />
          ))}

          {/* Storage racks */}
          {scene.racks.map((tile) => (
            <rect
              key={`r-${tile.x}-${tile.y}`}
              x={tile.x}
              y={tile.y}
              width={tile.w}
              height={tile.h}
              rx="2"
              fill={`url(#${id("rack")})`}
             
            />
          ))}

          {/* Shelving */}
          {scene.shelves.map((tile) => (
            <rect
              key={`s-${tile.x}-${tile.y}`}
              x={tile.x}
              y={tile.y}
              width={tile.w}
              height={tile.h}
              rx="2"
              fill={`url(#${id("shelf")})`}
             
            />
          ))}
        </svg>

        <MapDevice
          label="Hauilx - №64854"
          battery={54}
          preview="card"
          className="left-[53%] top-[33%]"
        >
          <DroneGlyph className="h-6 w-12" />
        </MapDevice>
        <MapDevice
          label="Hauilx - №98545"
          battery={72}
          preview="mini"
          className="left-[27%] top-[34%]"
        >
          <DroneGlyph className="h-6 w-12" />
        </MapDevice>
        <MapDevice
          label="Hauilx - №74210"
          battery={88}
          preview="mini"
          className="left-[80%] top-[13%]"
        >
          <DroneGlyph className="h-5 w-10" />
        </MapDevice>
      </div>

      <div className="absolute end-3 top-[38%] z-30 flex -translate-y-1/2 flex-col items-center gap-1.5">
        <div className="flex flex-col overflow-hidden rounded-xl border border-border-button-default bg-background-primary-default shadow-sm">
          <button
            type="button"
            aria-label="Zoom in"
            onClick={() => setZoom((value) => clamp(value + 0.1))}
            className="flex size-8 items-center justify-center text-text-secondary outline-none transition-colors hover:bg-background-secondary-hover focus-visible:ring-2 focus-visible:ring-border-focus-ring"
          >
            <RiAddLine className="size-4" aria-hidden />
          </button>
          <span aria-hidden className="mx-2 border-t border-separator-border" />
          <button
            type="button"
            aria-label="Zoom out"
            onClick={() => setZoom((value) => clamp(value - 0.1))}
            className="flex size-8 items-center justify-center text-text-secondary outline-none transition-colors hover:bg-background-secondary-hover focus-visible:ring-2 focus-visible:ring-border-focus-ring"
          >
            <RiSubtractLine className="size-4" aria-hidden />
          </button>
        </div>
        <button
          type="button"
          aria-label="Reset view"
          onClick={() => setZoom(1)}
          className="flex size-8 items-center justify-center rounded-xl border border-border-button-default bg-background-primary-default text-text-secondary shadow-sm outline-none transition-colors hover:bg-background-secondary-hover focus-visible:ring-2 focus-visible:ring-border-focus-ring"
        >
          <RiGridLine className="size-4" aria-hidden />
        </button>
      </div>
    </div>
  );
}
