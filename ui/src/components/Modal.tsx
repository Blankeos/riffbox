import { onCleanup, onMount, type JSX } from "solid-js";
import { Portal } from "solid-js/web";
import { IconClose } from "../icons";

interface ModalProps {
  onClose: () => void;
  title: string;
  subtitle?: string;
  wide?: boolean;
  children: JSX.Element;
}

/** Dialog with focus trap, escape to close, backdrop click, and focus restore. */
export function Modal(props: ModalProps) {
  let dialog!: HTMLDivElement;
  let previousFocus: Element | null = null;

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      props.onClose();
      return;
    }
    if (e.key !== "Tab") return;
    const focusables = Array.from(
      dialog.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      ),
    ).filter((el) => el.offsetParent !== null || el === document.activeElement);
    if (focusables.length === 0) {
      e.preventDefault();
      return;
    }
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (e.shiftKey && (document.activeElement === first || document.activeElement === dialog)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  onMount(() => {
    previousFocus = document.activeElement;
    dialog.focus();
    document.addEventListener("keydown", onKeyDown, true);
  });

  onCleanup(() => {
    document.removeEventListener("keydown", onKeyDown, true);
    if (previousFocus instanceof HTMLElement && document.contains(previousFocus)) {
      previousFocus.focus();
    }
  });

  return (
    <Portal>
      <div
        class="modal-backdrop"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) props.onClose();
        }}
      >
        <div
          ref={dialog}
          class={`modal${props.wide ? " wide" : ""}`}
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-title"
          tabindex="-1"
        >
          <div class="modal-head">
            <div>
              <h2 id="modal-title">{props.title}</h2>
              {props.subtitle && <p>{props.subtitle}</p>}
            </div>
            <button class="icon-btn" aria-label="Close dialog" onClick={props.onClose}>
              <IconClose size={17} />
            </button>
          </div>
          {props.children}
        </div>
      </div>
    </Portal>
  );
}
