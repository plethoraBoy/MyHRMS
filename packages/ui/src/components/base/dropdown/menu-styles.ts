/**
 * Shared visual recipe for Daylight menu surfaces.
 *
 * Select (a single-value listbox) and Dropdown (a free-form action menu) keep
 * their distinct React Aria semantics but consume the same panel, motion and
 * row treatments from here, so every menu in the product feels like one family.
 */

export const MENU_POPOVER_SURFACE = [
  // z-110 sits above the modal layer (z-100): a menu opened inside a Modal or
  // Drawer must render over it, not behind its backdrop.
  "z-110 max-w-[calc(100vw-32px)] overflow-y-auto",
  "rounded-2xl border border-border-button-default bg-background-primary-default p-2.5 shadow-dropdown",
  "transition duration-150 ease-out",
  "data-[entering]:opacity-0 data-[entering]:scale-95",
  "data-[exiting]:opacity-0 data-[exiting]:scale-95",
  "data-[placement=bottom]:origin-top-left rtl:data-[placement=bottom]:origin-top-right",
  "data-[placement=top]:origin-bottom-left rtl:data-[placement=top]:origin-bottom-right",
  "data-[placement=left]:origin-right data-[placement=right]:origin-left",
].join(" ");

export const MENU_POPOVER_WIDTH = "w-[266px]";

/**
 * Compact density: a 14px panel at 4px padding over px-2 py-1.5 rows, used by
 * the Select popover and the sidebar's account menu. Layer it over
 * MENU_POPOVER_SURFACE and MENU_ITEM; row radius sits concentric inside.
 */
export const MENU_POPOVER_COMPACT = "rounded-[14px] p-1";

export const MENU_ITEM_COMPACT = "px-2 py-1.5";

/** Compact panels bleed dividers through p-1 instead of p-2.5. */
export const MENU_DIVIDER_COMPACT = "-mx-1 my-0";

export const MENU_ITEMS_CONTAINER = "flex w-full flex-col gap-1 outline-none";

export const MENU_ITEM = [
  "flex w-full cursor-pointer items-center gap-2 rounded-lg p-2 text-start",
  "text-text-primary outline-none transition-colors",
].join(" ");

export const MENU_ITEM_ACTIVE = "bg-dropdown-item-hover-background";

export const MENU_ITEM_INTERACTIVE =
  "hover:bg-dropdown-item-hover-background focus-visible:bg-dropdown-item-hover-background";
