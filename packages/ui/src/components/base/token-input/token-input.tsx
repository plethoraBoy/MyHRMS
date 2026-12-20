"use client";

import {
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
  type Ref,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { Popover as AriaPopover } from "react-aria-components";
import { Chip } from "@workspace/ui/components/base/badges/chip";
import {
  MENU_ITEM,
  MENU_ITEM_ACTIVE,
  MENU_ITEM_COMPACT,
  MENU_POPOVER_COMPACT,
  MENU_POPOVER_SURFACE,
} from "@workspace/ui/components/base/dropdown/menu-styles";
import { HintText } from "@workspace/ui/components/base/input/hint-text";
import { useDirection } from "@workspace/ui/components/foundations/direction/direction";
import { ScrollFade, useScrollFade } from "@workspace/ui/components/foundations/scroll-fade/scroll-fade";
import { cx } from "@workspace/ui/utils/cx";
import { useDismissOnOutsidePress } from "@workspace/ui/utils/use-dismiss-on-outside-press";
import { bindTokenEditing, type EditDetails, type TokenInputChangeReason } from "./token-input-editing";
import {
  defaultCodec,
  isToken,
  normalizeValue,
  offsetText,
  removedTokens,
  replaceRange,
  sameValue,
  textDiff,
  valueLength,
  type TextRange,
  type Token,
  type TokenCodec,
  type TokenInputValue,
} from "./token-input-model";
import { createTokenView, type TokenHost, type TokenView } from "./token-input-view";
import { findTriggerMatch, lookBehind, mapDismissed, type DismissedMatch, type TriggerMatch, type TriggerRule } from "./trigger-match";
import { createUndoStack, type UndoStackOptions } from "./undo-stack";

export { defaultCodec, fromText, toLabel, toText } from "./token-input-model";
export type { Token, TokenCodec, TokenInputValue } from "./token-input-model";
export type { TriggerBoundary } from "./trigger-match";

/**
 * Token Input: a text field with atomic tokens, like the files, people and
 * commands in an AI prompt, and suggestion menus that open on "@", "/" or any
 * trigger you define.
 *
 *   <TokenInput
 *     aria-label="Message"
 *     placeholder="Ask anything, @ to add files, / for commands"
 *     triggers={[
 *       { char: "@", type: "file", title: "Files", items: files },
 *       { char: "/", type: "command", title: "Commands", boundary: "start", tone: "accent", items: commands },
 *     ]}
 *     onSubmit={(value) => send(toText(value))}
 *   />
 *
 * The value is text and tokens in order (`TokenInputValue`); `toText` writes
 * it as `[@label](type:value)` text for a request, a form or a draft, and
 * `fromText` reads that back. A token is one character to the caret: arrows
 * cross it in one press, Backspace removes it whole (or selects it first, or
 * turns it back into its text, with `tokenDeletion`), and copy and paste keep
 * it. Typing, deleting, pasting and undo run through the field's own history,
 * so Cmd+Z restores a removed token, and input methods compose as usual.
 *
 * A trigger opens its menu when a person types it at a word start (or only at
 * the very start, with `boundary: "start"`), filters as they type, and closes
 * when nothing matches, the caret leaves the match, or they press outside.
 * Arrows move the highlight while focus and caret stay in the field, Enter
 * or Tab inserts the highlighted item, and Escape dismisses that match until
 * its trigger is retyped; Ctrl+Space opens it again.
 *
 * The value model, matching, undo stack, contenteditable view and editing
 * layer live in the sibling files. The menu is a Daylight popover and listbox:
 * the field keeps real focus and owns the keyboard, and the rows only draw the
 * list.
 */

type IconComponent = ComponentType<{ className?: string; "aria-hidden"?: boolean | "true" | "false" }>;

/** One suggestion in a trigger's menu. */
export interface TokenSuggestion {
  /** Becomes the token's `value`. */
  id: string;
  /** What the row and the token show. Matched against the query. */
  label: string;
  /** Muted text at the end of the row, like a folder or a shortcut. */
  description?: string;
  /** Remix Icon shown in the row and on the token. */
  icon?: IconComponent;
  /** More words the query matches. */
  keywords?: string[];
  isDisabled?: boolean;
}

// Method-shaped, so a trigger of your own item type fits where a TokenTrigger is expected.
type Bivariant<F extends (...args: never[]) => unknown> = { method(...args: Parameters<F>): ReturnType<F> }["method"];

export interface TokenTrigger<T extends TokenSuggestion = TokenSuggestion> extends TriggerRule {
  /** The kind of token an insertion creates, like `"file"` or `"command"`. */
  type: string;
  /** The suggestions, or a loader called with the query and an AbortSignal once typing pauses. */
  items: readonly T[] | Bivariant<(query: string, signal: AbortSignal) => Promise<readonly T[]>>;
  /** How typing narrows `items` given as data. Default "contains", ignoring case and accents. Loaded items are not filtered. */
  filter?: "contains" | "startsWith" | Bivariant<(item: T, query: string) => boolean>;
  /** The menu's heading and accessible name, like "Files". */
  title?: string;
  /** How its tokens look: a grey chip, or one in the accent colour. Default "neutral". */
  tone?: "neutral" | "accent";
  /** Shown when nothing matches; without it the menu closes instead. */
  emptyState?: ReactNode;
  /** The token an item inserts. Default: this trigger's type, the item's id and label, its icon and the tone. */
  toToken?: Bivariant<(item: T) => Omit<Token, "id">>;
  /** Custom row content. Default: icon, label and description. */
  renderItem?: Bivariant<(item: T) => ReactNode>;
}

export interface TokenInputChangeDetails {
  reason: TokenInputChangeReason;
  /** Tokens the change removed. */
  removed: Token[];
  event?: Event;
}

export interface TokenInputHandle {
  /** The editable element. */
  element: HTMLDivElement | null;
  focus: (options?: { at?: "start" | "end" }) => void;
  /** Inserts text, a token (with a space after it) or a value at the caret, or at the end. One undo step. */
  insert: (content: string | Omit<Token, "id"> | TokenInputValue, options?: { at?: "caret" | "end" }) => boolean;
  clear: () => boolean;
  getValue: () => TokenInputValue;
  undo: () => boolean;
  redo: () => boolean;
}

export interface TokenInputProps {
  /** Controlled value. */
  value?: TokenInputValue;
  defaultValue?: TokenInputValue;
  onValueChange?: (value: TokenInputValue, details: TokenInputChangeDetails) => void;
  /** Runs on the submit shortcut, never while an input method composes or a menu is open. */
  onSubmit?: (value: TokenInputValue) => void;
  /** "enter": Enter submits and Shift+Enter breaks the line. "mod+enter": Cmd/Ctrl+Enter submits. Default "enter". */
  submitShortcut?: "enter" | "mod+enter";
  /**
   * False makes a one-line field, like an input in a pill composer: Enter
   * always submits, pasted line breaks become spaces, and long text scrolls
   * sideways with the caret kept in view. Default true.
   */
  multiline?: boolean;
  /** Backspace or Delete next to a token: removes it, selects it first, or turns it back into its text. Default "whole". */
  tokenDeletion?: "whole" | "select" | "revert";
  /** What a copy puts in plain text: codec text that pastes back as tokens, or the labels. Default "codec". */
  copy?: "codec" | "label";
  /** Token ↔ text conversion. Default `[@label](type:value)`. */
  codec?: TokenCodec;
  /** The suggestion menus, one per trigger character. */
  triggers?: TokenTrigger[];
  /** Custom content inside each token's chip. Default: its icon and label. */
  renderToken?: (token: Token) => ReactNode;
  /** What screen readers hear after a token's label. Default its type, like "file". */
  getTokenDescription?: (token: Token) => string;
  /** Undo depth and how long typing joins one step. */
  history?: UndoStackOptions;
  placeholder?: string;
  "aria-label"?: string;
  "aria-labelledby"?: string;
  isDisabled?: boolean;
  isReadOnly?: boolean;
  autoFocus?: boolean;
  /** The editable box: size, padding, max height. */
  className?: string;
  /** The suggestion menu's panel. */
  menuClassName?: string;
  ref?: Ref<TokenInputHandle>;
}

type Menu = { rule: number; match: TriggerMatch };
type Loaded = { query: string; items: readonly TokenSuggestion[]; loading: boolean; rule: number };
type MenuIds = { list: string; option: (index: number) => string };

// Reasons a person caused, which a trigger menu follows.
const userReasons = new Set<string>(["input-change", "paste", "drop", "cut"]);

// A controlled value passed back as the same array keeps its normalized form,
// so tokens keep their ids and hosts.
const normalized = new WeakMap<TokenInputValue, TokenInputValue>();
function normalizedOnce(value: TokenInputValue) {
  let result = normalized.get(value);
  if (!result) normalized.set(value, (result = normalizeValue(value)));
  return result;
}

const caretAt = (offset: number): TextRange => ({ start: offset, end: offset });
const defaultDescription = (token: Token) => token.type;

// The host is the atomic box the caret steps over: layout only, plus the
// selection ring. The chip inside paints the token.
const TOKEN_HOST =
  "mx-px inline-flex max-w-full items-center rounded-md align-bottom whitespace-nowrap select-none transition-shadow duration-150 data-[selected]:ring-2 data-[selected]:ring-border-focus-ring";
const TOKEN_CHIP = "h-5 max-w-full gap-1 px-1 py-0 text-body-medium";
// The grey chip wears the menu's highlighted-row fill: neutral-100 on light
// cards, and a step lighter than the card in dark, never darker. The accent
// chip wears the ghost button pair, so both follow light and dark.
const TOKEN_TONE = {
  neutral: "bg-dropdown-item-hover-background text-text-primary",
  accent: "bg-button-ghost-background text-button-ghost-foreground",
} as const;

type EngineProps = {
  onValueChange?: TokenInputProps["onValueChange"];
  onSubmit?: TokenInputProps["onSubmit"];
  submitShortcut: "enter" | "mod+enter";
  multiline: boolean;
  tokenDeletion: "whole" | "select" | "revert";
  copy: "codec" | "label";
  codec: TokenCodec;
  triggers?: TokenTrigger[];
  getTokenDescription?: (token: Token) => string;
  historyOptions?: UndoStackOptions;
  isDisabled: boolean;
  isReadOnly: boolean;
};

/**
 * The editor's state and behaviour, outside React: the DOM is the editor's,
 * and edits arrive from native events faster than renders. React hears
 * about what it shows: the hosts, emptiness, the open match and the status.
 */
function createTokenEngine({
  initial,
  props,
  viewRef,
  elementRef,
  setEmpty,
  setMenu,
  setStatus,
}: {
  initial: TokenInputValue;
  props: RefObject<EngineProps>;
  viewRef: RefObject<TokenView | null>;
  elementRef: RefObject<HTMLDivElement | null>;
  setEmpty: (empty: boolean) => void;
  setMenu: (menu: Menu | null) => void;
  setStatus: (update: (previous: string) => string) => void;
}) {
  let committed = initial;
  let selection: TextRange | null = null;
  let focused = false;
  let composing = false;
  let current: Menu | null = null;
  let dismissed: DismissedMatch[] = [];
  let messages: string[] = [];
  const history = createUndoStack<{ value: TokenInputValue; selection: TextRange | null }>(
    { value: committed, selection: null },
    () => props.current.historyOptions,
  );

  const rules = (): TriggerRule[] => props.current.triggers ?? [];
  const describe = (token: Token) => (props.current.getTokenDescription ?? defaultDescription)(token);
  const editable = () => !props.current.isDisabled && !props.current.isReadOnly;

  // Says what happened to tokens, joined, so several changes at once are one message.
  function say(message: string) {
    messages.push(message);
    setStatus((previous) => {
      const next = messages.join(". ");
      return next === previous ? `${next} ` : next;
    });
    queueMicrotask(() => (messages = []));
  }

  function render(after?: TextRange) {
    const view = viewRef.current;
    if (!view) return;
    view.render(committed);
    const length = valueLength(committed);
    const target = after ?? (focused ? selection : null);
    if (target && focused) {
      view.select({ start: Math.min(target.start, length), end: Math.min(target.end, length) });
      if (!props.current.multiline) revealCaret(Math.min(target.end, length));
    }
    markSelected();
  }

  // A one-line field scrolls sideways: after a programmatic caret move, like
  // a chip landing at the end, the caret is brought back into view.
  function revealCaret(offset: number) {
    const element = elementRef.current;
    const rect = viewRef.current?.rectAt(offset);
    if (!element || !rect) return;
    const box = element.getBoundingClientRect();
    const margin = 8;
    if (rect.x > box.right - margin) element.scrollLeft += rect.x - box.right + margin;
    else if (rect.x < box.left + margin) element.scrollLeft -= box.left + margin - rect.x;
  }

  // Tokens inside the selection, or the one Backspace selected, carry data-selected.
  function markSelected() {
    const element = elementRef.current;
    if (!element) return;
    const range = selection && selection.start !== selection.end ? selection : null;
    let at = 0;
    const inside = new Set<string>();
    for (const segment of committed) {
      if (isToken(segment) && range && at >= range.start && at < range.end) inside.add(segment.id!);
      at += isToken(segment) ? 1 : segment.length;
    }
    element.querySelectorAll<HTMLElement>("[data-token-id]").forEach((host) => {
      host.toggleAttribute("data-selected", inside.has(host.getAttribute("data-token-id")!));
    });
  }

  function commit(next: TokenInputValue, { reason, event, selection: after, group, record = true }: EditDetails & { record?: boolean }) {
    const before = committed;
    // A one-line field holds no line breaks: pasted or dropped ones become spaces.
    const value = normalizeValue(
      props.current.multiline ? next : next.map((segment) => (typeof segment === "string" ? segment.replace(/\r?\n/g, " ") : segment)),
    );
    normalized.set(value, value);
    if (sameValue(before, value)) {
      if (after) setSelection(after);
      return false;
    }
    const removed = removedTokens(before, value);
    committed = value;
    if (after) selection = after;
    render(after);
    if (record) history.record({ value, selection: after ?? null }, { group });
    setEmpty(valueLength(value) === 0);
    props.current.onValueChange?.(value, { reason, removed, event });
    const diff = textDiff(offsetText(before), offsetText(value));
    onInput(diff.range, diff.inserted.length, userReasons.has(reason));
    for (const token of removed) say(`Removed ${describe(token)} ${token.label}`);
    return true;
  }

  function setSelection(next: TextRange | null) {
    selection = next;
    if (next && viewRef.current && focused) viewRef.current.select(next);
    markSelected();
    onSelection();
  }

  // Inserts at a range: text, a token followed by a space unless one follows, or a value.
  function insertAt(range: TextRange, content: string | Omit<Token, "id"> | TokenInputValue, reason: TokenInputChangeReason) {
    const inserted: TokenInputValue = Array.isArray(content)
      ? normalizeValue(content)
      : typeof content === "string"
        ? [content]
        : normalizeValue([content as Token]);
    const token = inserted.length === 1 && isToken(inserted[0]) ? inserted[0] : undefined;
    const following = offsetText(committed)[range.end];
    if (token && (following === undefined || !/\s/.test(following))) inserted.push(" ");
    const end = range.start + valueLength(inserted);
    if (!commit(replaceRange(committed, range, inserted), { reason, selection: caretAt(end) })) return false;
    if (token) say(`Inserted ${describe(token)} ${token.label}`);
    return true;
  }

  function undo(event?: Event) {
    const entry = history.undo();
    return !!entry && commit(entry.value, { reason: "undo", event, selection: entry.selection ?? undefined, record: false });
  }

  function redo(event?: Event) {
    const entry = history.redo();
    return !!entry && commit(entry.value, { reason: "redo", event, selection: entry.selection ?? undefined, record: false });
  }

  /* ---------------------------------------------- the match and its menu */

  // The caret, or null while unfocused or with a selection.
  const caret = () => (focused && selection && selection.start === selection.end ? selection.end : null);

  function matchAtCaret() {
    const at = caret();
    if (at === null) return null;
    const offset = Math.max(0, at - lookBehind(rules()));
    return findTriggerMatch(offsetText(committed).slice(offset, at), offset, rules());
  }

  function enter(found: { rule: number; match: TriggerMatch }) {
    current = found;
    setMenu(found);
  }

  // Ends the match. Escape also remembers it as dismissed, so it stays
  // closed until its trigger is deleted or retyped.
  function end({ dismiss = false } = {}) {
    if (!current) return;
    if (dismiss) {
      const at = caret() ?? current.match.end;
      dismissed.push({ trigger: current.match.trigger, start: current.match.start, end: Math.max(at, current.match.end) });
    }
    current = null;
    setMenu(null);
  }

  // Opens the match at the caret, even a dismissed one, for Ctrl+Space.
  function reopen() {
    const found = matchAtCaret();
    if (!found) return false;
    dismissed = dismissed.filter((entry) => entry.start !== found.match.start);
    enter(found);
    return true;
  }

  // An edit moves dismissed matches, then finds the match at the caret. A
  // match opens only when a person's edit touched it: never on focus, a
  // caret move or a program's edit.
  function onInput(range: TextRange, inserted: number, user: boolean) {
    dismissed = dismissed.flatMap((entry) => mapDismissed(entry, range, inserted) ?? []);
    if (composing) return;
    const found = matchAtCaret();
    const isDismissed =
      !!found && dismissed.some((entry) => entry.start === found.match.start && entry.trigger === found.match.trigger);
    const editEnd = range.start + inserted;
    const touched = !!found && range.start <= found.match.end && editEnd >= found.match.start;
    const same = !!found && current?.match.start === found.match.start && current.match.trigger === found.match.trigger;
    if (!found || isDismissed || (!same && !(user && touched))) return end();
    enter(found);
  }

  // The caret left the match: it closes. A caret still in the same match stays.
  function onSelection() {
    if (!current) return;
    const at = caret();
    if (at === null || at < current.match.start + current.match.trigger.length) return end();
    if (matchAtCaret()?.match.start !== current.match.start) end();
  }

  function choose(item: TokenSuggestion) {
    if (!current || item.isDisabled) return;
    const trigger = props.current.triggers?.[current.rule];
    const at = caret();
    if (!trigger || at === null) return;
    const token = trigger.toToken?.(item) ?? {
      type: trigger.type,
      value: item.id,
      label: item.label,
      data: { icon: item.icon, tone: trigger.tone ?? "neutral", trigger: trigger.char },
    };
    const range = { start: current.match.start, end: at };
    end();
    insertAt(range, token, "item-press");
  }

  return {
    latest: () => committed,
    editable,
    codec: () => props.current.codec,
    tokenDeletion: () => props.current.tokenDeletion,
    copy: () => props.current.copy,
    submitShortcut: () => props.current.submitShortcut,
    multiline: () => props.current.multiline,
    describe,
    commit,
    seal: history.seal,
    undo,
    redo,
    canSubmit: () => !!props.current.onSubmit,
    submit: () => props.current.onSubmit?.(committed),
    say,
    composing: () => composing,
    setComposing(next: boolean) {
      composing = next;
    },
    setSelection,
    setFocused(next: boolean) {
      focused = next;
      if (!next) onSelection();
    },
    // Menu and component plumbing.
    render,
    insertAt,
    choose,
    end,
    reopen,
    current: () => current,
    selection: () => (focused ? selection : null),
    // A value from outside, like a controlled reset after sending, is its own undo step.
    // Chips get their label from React a commit later, which widens them;
    // a one-line field checks the caret is still in view once they have.
    revealSelection() {
      if (!props.current.multiline && focused && selection) revealCaret(selection.end);
    },
    setFromOutside(value: TokenInputValue) {
      if (value === committed) return;
      if (!sameValue(value, committed)) history.record({ value, selection: null });
      committed = value;
      render();
      setEmpty(valueLength(value) === 0);
    },
    focus(at: "start" | "end" = "end") {
      const element = elementRef.current;
      if (!element) return;
      element.focus({ preventScroll: true });
      focused = true;
      setSelection(caretAt(at === "start" ? 0 : valueLength(committed)));
    },
    undoRedo: { undo: () => undo(), redo: () => redo() },
  };
}

type Engine = ReturnType<typeof createTokenEngine>;

export function TokenInput({
  value: controlledValue,
  defaultValue,
  onValueChange,
  onSubmit,
  submitShortcut = "enter",
  multiline = true,
  tokenDeletion = "whole",
  copy = "codec",
  codec = defaultCodec,
  triggers,
  renderToken,
  getTokenDescription,
  history: historyOptions,
  placeholder,
  "aria-label": ariaLabel,
  "aria-labelledby": ariaLabelledby,
  isDisabled = false,
  isReadOnly = false,
  autoFocus,
  className,
  menuClassName,
  ref,
}: TokenInputProps) {
  // Props read from long-lived callbacks.
  const props = useRef<EngineProps>({ onValueChange, onSubmit, submitShortcut, multiline, tokenDeletion, copy, codec, triggers, getTokenDescription, historyOptions, isDisabled, isReadOnly });
  props.current = { onValueChange, onSubmit, submitShortcut, multiline, tokenDeletion, copy, codec, triggers, getTokenDescription, historyOptions, isDisabled, isReadOnly };

  const elementRef = useRef<HTMLDivElement | null>(null);
  const anchorRef = useRef<HTMLSpanElement | null>(null);
  const viewRef = useRef<TokenView | null>(null);
  const [hosts, setHosts] = useState<TokenHost[]>([]);
  const [empty, setEmpty] = useState(() => valueLength(normalizedOnce(controlledValue ?? defaultValue ?? [])) === 0);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [status, setStatus] = useState("");
  const [activeIndex, setActiveIndex] = useState(-1);

  // The editor's state lives outside React; see createTokenEngine.
  const engine = useState(() =>
    createTokenEngine({
      initial: normalizedOnce(controlledValue ?? defaultValue ?? []),
      props,
      viewRef,
      elementRef,
      setEmpty,
      setMenu,
      setStatus,
    }),
  )[0];

  useLayoutEffect(() => engine.revealSelection(), [hosts, engine]);

  // A controlled value that differs from what the field last committed.
  useLayoutEffect(() => {
    if (controlledValue === undefined) return;
    engine.setFromOutside(normalizedOnce(controlledValue));
  }, [controlledValue, engine]);

  useImperativeHandle(
    ref,
    () => ({
      get element() {
        return elementRef.current;
      },
      focus: (options) => engine.focus(options?.at),
      insert: (content, options) => {
        const length = valueLength(engine.latest());
        const range = options?.at === "end" ? caretAt(length) : (engine.selection() ?? caretAt(length));
        return engine.insertAt(range, content, "imperative");
      },
      clear: () => engine.commit([], { reason: "imperative", selection: caretAt(0) }),
      getValue: () => engine.latest(),
      undo: engine.undoRedo.undo,
      redo: engine.undoRedo.redo,
    }),
    [engine],
  );

  const hostClassName = useCallback(() => TOKEN_HOST, []);

  const trigger = menu ? triggers?.[menu.rule] : undefined;
  const loaded = useSuggestions(trigger, menu);
  const visible = !!menu && !!trigger && (loaded.items.length > 0 || loaded.loading || !!trigger.emptyState);

  const baseId = useId();
  const ids = useMemo<MenuIds>(
    () => ({ list: `${baseId}-listbox`, option: (index: number) => `${baseId}-option-${index}` }),
    [baseId],
  );

  // The highlighted row follows the query: the first row after typing
  // forward, none after a deletion, so Enter behaves like it did under the
  // old autocomplete wiring.
  const lastQuery = useRef<{ start: number; query: string } | null>(null);
  useEffect(() => {
    if (!menu) {
      lastQuery.current = null;
      setActiveIndex(-1);
      return;
    }
    const previous = lastQuery.current;
    const shrank = previous?.start === menu.match.start && menu.match.query.length < previous.query.length;
    setActiveIndex(shrank ? -1 : 0);
    lastQuery.current = { start: menu.match.start, query: menu.match.query };
  }, [menu]);

  const active =
    activeIndex >= 0 && loaded.items[activeIndex] && !loaded.items[activeIndex].isDisabled ? activeIndex : -1;
  const navigation = useRef<{ items: readonly TokenSuggestion[]; active: number }>({ items: [], active: -1 });
  navigation.current = { items: loaded.items, active: activeIndex };

  const navigate = useCallback((key: string) => {
    const { items, active: highlighted } = navigation.current;
    const available = items.flatMap((item, index) => (item.isDisabled ? [] : [index]));
    if (!available.length) return;
    const position = available.indexOf(highlighted);
    if (key === "PageDown") return setActiveIndex(available[Math.min((position < 0 ? 0 : position) + 5, available.length - 1)]);
    if (key === "PageUp") return setActiveIndex(available[Math.max((position < 0 ? 0 : position) - 5, 0)]);
    if (key === "ArrowDown") return setActiveIndex(position < 0 ? available[0] : available[Math.min(position + 1, available.length - 1)]);
    setActiveIndex(position <= 0 ? available[0] : available[position - 1]);
  }, []);

  const chooseActive = useCallback(() => {
    const { items, active: highlighted } = navigation.current;
    const index =
      highlighted >= 0 && items[highlighted] && !items[highlighted].isDisabled
        ? highlighted
        : items.findIndex((item) => !item.isDisabled);
    const item = items[index];
    if (!item || item.isDisabled) return false;
    engine.choose(item);
    return true;
  }, [engine]);

  return (
    <div className="relative min-w-0" data-slot="token-input">
      <TokenEditor
        elementRef={elementRef}
        viewRef={viewRef}
        engine={engine}
        hostClassName={hostClassName}
        setHosts={setHosts}
        menuOpen={visible}
        listId={ids.list}
        activeOptionId={visible && active >= 0 ? ids.option(active) : undefined}
        onNavigate={navigate}
        onChoose={chooseActive}
        multiline={multiline}
        hasTriggers={!!triggers?.length}
        empty={empty}
        placeholder={placeholder}
        ariaLabel={ariaLabel}
        ariaLabelledby={ariaLabelledby}
        isDisabled={isDisabled}
        isReadOnly={isReadOnly}
        autoFocus={autoFocus}
        className={className}
      />
      {triggers?.length ? (
        <SuggestionMenu
          anchorRef={anchorRef}
          elementRef={elementRef}
          viewRef={viewRef}
          menu={menu}
          trigger={trigger}
          loaded={loaded}
          isOpen={visible}
          activeIndex={active}
          setActiveIndex={setActiveIndex}
          ids={ids}
          onChoose={engine.choose}
          onDismiss={() => engine.end()}
          className={menuClassName}
        />
      ) : null}
      <span ref={anchorRef} aria-hidden className="pointer-events-none absolute w-0" />
      {hosts.map(({ id, token, host }) => {
        const tone = (token.data?.tone as "neutral" | "accent" | undefined) ?? "neutral";
        return createPortal(
          <Chip color="gray" className={cx(TOKEN_CHIP, TOKEN_TONE[tone])}>
            {renderToken ? renderToken(token) : <DefaultToken token={token} />}
          </Chip>,
          host,
          id,
        );
      })}
      <span role="status" className="sr-only">
        {status}
      </span>
    </div>
  );
}

function DefaultToken({ token }: { token: Token }) {
  const Icon = token.data?.icon as IconComponent | undefined;
  return (
    <>
      {Icon ? <Icon className="size-3.5 shrink-0 opacity-80" aria-hidden /> : null}
      <span className="truncate">{token.label}</span>
    </>
  );
}

/* ------------------------------------------------------------------ editor */

const MENU_KEYS = new Set(["ArrowDown", "ArrowUp", "PageDown", "PageUp"]);

function TokenEditor({
  elementRef,
  viewRef,
  engine,
  hostClassName,
  setHosts,
  menuOpen,
  listId,
  activeOptionId,
  onNavigate,
  onChoose,
  multiline,
  hasTriggers,
  empty,
  placeholder,
  ariaLabel,
  ariaLabelledby,
  isDisabled,
  isReadOnly,
  autoFocus,
  className,
}: {
  elementRef: RefObject<HTMLDivElement | null>;
  viewRef: RefObject<TokenView | null>;
  engine: Engine;
  hostClassName: (token: Token) => string;
  setHosts: (hosts: TokenHost[]) => void;
  menuOpen: boolean;
  listId: string;
  activeOptionId?: string;
  onNavigate: (key: string) => void;
  onChoose: () => boolean;
  multiline: boolean;
  hasTriggers: boolean;
  empty: boolean;
  placeholder?: string;
  ariaLabel?: string;
  ariaLabelledby?: string;
  isDisabled: boolean;
  isReadOnly: boolean;
  autoFocus?: boolean;
  className?: string;
}) {
  // Binds the view and the editing layer once the element exists.
  useLayoutEffect(() => {
    const element = elementRef.current;
    if (!element) return;
    const view = createTokenView(element, {
      describe: engine.describe,
      hostClassName,
      onHosts: () => setHosts(view.hosts()),
    });
    viewRef.current = view;
    engine.render();
    const unbind = bindTokenEditing(element, view, engine);
    return () => {
      unbind();
      view.destroy();
      viewRef.current = null;
    };
  }, [elementRef, viewRef, engine, hostClassName, setHosts]);

  useEffect(() => {
    if (autoFocus) engine.focus("end");
  }, [autoFocus, engine]);

  // An open menu's keys win over the editor's own, like Enter sending a
  // prompt: caught in the capture phase, before the editing layer sees them.
  useEffect(() => {
    const element = elementRef.current;
    if (!element || !hasTriggers) return;
    const onKey = (event: KeyboardEvent) => {
      if (!element.contains(event.target as Node) || event.isComposing || event.keyCode === 229) return;
      if (event.key === " " && event.ctrlKey && !event.metaKey) {
        if (engine.reopen()) event.preventDefault();
        return;
      }
      if (!engine.current() || !menuOpen) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        return engine.end({ dismiss: true });
      }
      if (MENU_KEYS.has(event.key)) {
        event.preventDefault();
        return onNavigate(event.key);
      }
      if (event.key === "Enter" || (event.key === "Tab" && !event.shiftKey)) {
        if (!onChoose()) return;
        event.preventDefault();
        event.stopPropagation();
      }
    };
    const doc = element.ownerDocument;
    doc.addEventListener("keydown", onKey, true);
    return () => doc.removeEventListener("keydown", onKey, true);
  }, [elementRef, engine, hasTriggers, menuOpen, onNavigate, onChoose]);

  return (
    <div
      ref={elementRef}
      role="textbox"
      aria-multiline={multiline}
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledby}
      aria-placeholder={placeholder}
      aria-disabled={isDisabled || undefined}
      aria-readonly={isReadOnly || undefined}
      aria-autocomplete={hasTriggers ? "list" : undefined}
      aria-haspopup={hasTriggers ? "listbox" : undefined}
      aria-controls={menuOpen ? listId : undefined}
      aria-activedescendant={menuOpen ? activeOptionId : undefined}
      contentEditable={!isDisabled}
      suppressContentEditableWarning
      spellCheck
      tabIndex={isDisabled ? -1 : 0}
      data-empty={empty || undefined}
      data-disabled={isDisabled || undefined}
      onBlur={(event) => {
        // Like an input, a one-line field shows its start again once left.
        if (!multiline && event.currentTarget.ownerDocument.activeElement !== event.currentTarget) {
          event.currentTarget.scrollLeft = 0;
        }
      }}
      className={cx(
        "relative min-h-5 w-full cursor-text rounded-lg text-body-regular text-text-primary caret-accent-500 outline-none",
        multiline
          ? "overflow-y-auto break-words whitespace-pre-wrap"
          : "h-5 overflow-x-auto overflow-y-hidden whitespace-pre [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
        "data-[empty]:before:pointer-events-none data-[empty]:before:absolute data-[empty]:before:text-text-placeholder data-[empty]:before:content-[attr(aria-placeholder)]",
        "data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50",
        className,
      )}
    />
  );
}

/* -------------------------------------------------------------------- menu */

const fold = (text: string) => text.normalize("NFD").replace(/\p{M}+/gu, "").toLowerCase();

function matchesQuery(item: TokenSuggestion, query: string, filter: TokenTrigger["filter"]) {
  if (typeof filter === "function") return filter(item, query);
  const needle = fold(query);
  return [item.label, ...(item.keywords ?? [])].some((word) => {
    const hay = fold(word);
    return filter === "startsWith" ? hay.startsWith(needle) : hay.includes(needle);
  });
}

/** The items a trigger shows for its query: filtered data at once, or a loader's results once typing pauses. */
function useSuggestions(trigger: TokenTrigger | undefined, menu: Menu | null): Loaded {
  const query = menu?.match.query ?? "";
  const rule = menu?.rule ?? -1;
  const items = trigger?.items;
  const filter = trigger?.filter ?? "contains";

  const filtered = useMemo(() => {
    if (!items || typeof items === "function") return null;
    return items.filter((item) => matchesQuery(item, query, filter));
  }, [items, filter, query]);

  // The last results a loader gave. Within one trigger they stay up while
  // the next query loads; a new trigger starts empty.
  const [loaded, setLoaded] = useState<{ query: string; items: readonly TokenSuggestion[]; rule: number }>({
    query: "",
    items: [],
    rule: -1,
  });
  const open = !!menu;
  useEffect(() => {
    if (!open || typeof items !== "function") return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      items(query, controller.signal).then(
        (result) => !controller.signal.aborted && setLoaded({ query, items: result, rule }),
        () => !controller.signal.aborted && setLoaded({ query, items: [], rule }),
      );
    }, 150);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [open, items, query, rule]);

  if (filtered) return { query, items: filtered, loading: false, rule };
  const same = loaded.rule === rule;
  return { query, items: same ? loaded.items : [], loading: open && (!same || loaded.query !== query), rule };
}

function SuggestionMenu({
  anchorRef,
  elementRef,
  viewRef,
  menu,
  trigger,
  loaded,
  isOpen,
  activeIndex,
  setActiveIndex,
  ids,
  onChoose,
  onDismiss,
  className,
}: {
  anchorRef: RefObject<HTMLSpanElement | null>;
  elementRef: RefObject<HTMLDivElement | null>;
  viewRef: RefObject<TokenView | null>;
  menu: Menu | null;
  trigger: TokenTrigger | undefined;
  loaded: Loaded;
  isOpen: boolean;
  activeIndex: number;
  setActiveIndex: (index: number) => void;
  ids: MenuIds;
  onChoose: (item: TokenSuggestion) => void;
  onDismiss: () => void;
  className?: string;
}) {
  const direction = useDirection();
  const popoverRef = useRef<HTMLElement | null>(null);
  const fade = useScrollFade();
  const outsideRefs = useMemo(() => [elementRef, popoverRef] as RefObject<HTMLElement | null>[], [elementRef]);
  useDismissOnOutsidePress(isOpen, onDismiss, outsideRefs);

  // The menu hangs under the trigger character, so it stays put while the
  // query grows. The anchor is a zero-width span at the trigger's caret box.
  const start = menu?.match.start ?? null;
  useLayoutEffect(() => {
    const anchor = anchorRef.current;
    const view = viewRef.current;
    if (start === null || !anchor || !view) return;
    const rect = view.rectAt(start);
    const box = anchor.offsetParent?.getBoundingClientRect();
    if (!rect || !box) return;
    anchor.style.left = `${rect.x - box.x}px`;
    anchor.style.top = `${rect.y - box.y}px`;
    anchor.style.height = `${rect.height}px`;
  }, [start, anchorRef, viewRef]);

  // The highlighted row stays in the list's viewport as arrows move it.
  // Scrolling the list itself, not scrollIntoView, keeps the page still.
  const listRef = useRef<HTMLDivElement | null>(null);
  const rows = useRef<(HTMLDivElement | null)[]>([]);
  useEffect(() => {
    if (activeIndex < 0) return;
    const list = listRef.current;
    const row = rows.current[activeIndex];
    if (!list || !row) return;
    const box = list.getBoundingClientRect();
    const rowBox = row.getBoundingClientRect();
    if (rowBox.top < box.top) list.scrollTop -= box.top - rowBox.top;
    else if (rowBox.bottom > box.bottom) list.scrollTop += rowBox.bottom - box.bottom;
  }, [activeIndex]);

  const items = loaded.items;
  return (
    <AriaPopover
      ref={popoverRef as RefObject<HTMLElement>}
      triggerRef={anchorRef}
      isOpen={isOpen}
      isNonModal
      placement="bottom start"
      offset={6}
      className={cx(MENU_POPOVER_SURFACE, MENU_POPOVER_COMPACT, "flex w-72 flex-col overflow-hidden", className)}
    >
      {/* A press in the menu must not take focus or the caret from the field. */}
      <div dir={direction} className="relative flex min-h-0 flex-col" onMouseDown={(event) => event.preventDefault()}>
        {trigger?.title ? (
          <div aria-hidden className="shrink-0 px-2 pt-1 pb-1 text-body-2-medium text-text-tertiary">
            {trigger.title}
          </div>
        ) : null}
        <div className="relative flex min-h-0 flex-col">
          <div
            ref={listRef}
            id={ids.list}
            role="listbox"
            aria-label={trigger?.title ?? "Suggestions"}
            aria-busy={loaded.loading || undefined}
            onScroll={fade.onScroll}
            className="flex max-h-72 min-h-0 flex-col gap-0.5 overflow-y-auto overscroll-contain outline-none [scrollbar-width:thin]"
          >
            {items.map((item, index) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.id}
                  ref={(node) => {
                    rows.current[index] = node;
                  }}
                  id={ids.option(index)}
                  role="option"
                  aria-selected={index === activeIndex}
                  aria-disabled={item.isDisabled || undefined}
                  onMouseMove={item.isDisabled ? undefined : () => setActiveIndex(index)}
                  onClick={item.isDisabled ? undefined : () => onChoose(item)}
                  className={cx(
                    MENU_ITEM,
                    MENU_ITEM_COMPACT,
                    "cursor-pointer",
                    index === activeIndex && MENU_ITEM_ACTIVE,
                    item.isDisabled && "cursor-not-allowed opacity-50",
                  )}
                >
                  {trigger?.renderItem ? (
                    trigger.renderItem(item)
                  ) : (
                    <>
                      {Icon ? <Icon className="size-4 shrink-0 text-foreground-icon-secondary" aria-hidden /> : null}
                      <span className="min-w-0 flex-1 truncate text-body-medium text-text-primary">{item.label}</span>
                      {item.description ? (
                        <span className="max-w-[45%] shrink-0 truncate text-body-2-regular text-text-tertiary">{item.description}</span>
                      ) : null}
                    </>
                  )}
                </div>
              );
            })}
            {items.length === 0 ? (
              <HintText className="px-2 py-1.5 text-text-tertiary">
                {loaded.loading ? "Searching…" : trigger?.emptyState}
              </HintText>
            ) : null}
          </div>
          <ScrollFade progress={fade.progress} />
        </div>
      </div>
    </AriaPopover>
  );
}
