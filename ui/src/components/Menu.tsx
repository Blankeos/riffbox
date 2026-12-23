import { createSignal, createUniqueId, onCleanup, Show, type JSX } from "solid-js";

interface Props {
  /** Accessible name of the popup. */
  label: string;
  trigger: JSX.Element;
  triggerClass: string;
  triggerLabel?: string;
  title?: string;
  disabled?: boolean;
  onOpen?: () => void;
  children: JSX.Element;
}

/** Menu button (WAI-ARIA pattern). Children are buttons with role="menuitem" or "menuitemradio". */
export function Menu(props: Props) {
  const [open, setOpen] = createSignal(false);
  const id = createUniqueId();
  let wrap!: HTMLDivElement;
  let trigger!: HTMLButtonElement;

  const items = () => [...wrap.querySelectorAll<HTMLElement>('[role^="menuitem"]')];
  const focusAt = (index: number) => items().at(index % items().length)?.focus();

  /** Popovers sit in the top layer, so a scrolling sidebar can't clip them. */
  const place = (menu: HTMLElement) => {
    menu.showPopover();
    const { top, bottom, left } = trigger.getBoundingClientRect();
    const below = window.innerHeight - bottom;
    const above = below < menu.offsetHeight + 16 && top > below;
    menu.style.left = `${Math.min(left, window.innerWidth - menu.offsetWidth - 8)}px`;
    menu.style.maxHeight = `${(above ? top : below) - 16}px`;
    if (above) menu.style.bottom = `${window.innerHeight - top + 4}px`;
    else menu.style.top = `${bottom + 4}px`;
  };

  const show = (focusIndex?: number) => {
    props.onOpen?.();
    setOpen(true);
    if (focusIndex !== undefined) queueMicrotask(() => focusAt(focusIndex));
  };
  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) trigger.focus();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (!open()) {
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      show(e.key === "ArrowDown" ? 0 : -1);
    } else if (e.key === "Escape") {
      close(true);
    } else if (e.key === "Tab") {
      close(false);
      return;
    } else {
      const at = items().indexOf(document.activeElement as HTMLElement);
      if (e.key === "ArrowDown") focusAt(at + 1);
      else if (e.key === "ArrowUp") focusAt(at < 0 ? -1 : at - 1);
      else if (e.key === "Home") focusAt(0);
      else if (e.key === "End") focusAt(-1);
      else if (e.key === "Enter" || e.key === " ") {
        e.stopPropagation();
        return;
      } else return;
    }
    e.preventDefault();
    e.stopPropagation();
  };

  const onOutside = (e: PointerEvent) => {
    if (open() && !wrap.contains(e.target as Node)) close(false);
  };
  document.addEventListener("pointerdown", onOutside, true);
  onCleanup(() => document.removeEventListener("pointerdown", onOutside, true));

  return (
    <div class="menu-wrap" ref={wrap} on:keydown={onKeyDown}>
      <button
        ref={trigger}
        class={props.triggerClass}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open()}
        aria-controls={open() ? id : undefined}
        aria-label={props.triggerLabel}
        title={props.title}
        disabled={props.disabled}
        // detail is 0 when the click came from the keyboard: move focus into the menu.
        onClick={(e) => (open() ? close(false) : show(e.detail === 0 ? 0 : undefined))}
      >
        {props.trigger}
      </button>
      <Show when={open()}>
        <div
          id={id}
          ref={(el) => queueMicrotask(() => place(el))}
          class="menu"
          popover="manual"
          role="menu"
          aria-label={props.label}
          onClick={(e) => {
            if ((e.target as HTMLElement).closest('[role^="menuitem"]')) close(false);
          }}
        >
          {props.children}
        </div>
      </Show>
    </div>
  );
}
