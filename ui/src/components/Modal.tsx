import { onCleanup, onMount, type JSX } from "solid-js";
import { IconClose } from "../icons";

interface Props {
  title: string;
  subtitle?: string;
  /** `wide` for two-column content, `side` for a panel along the right edge. */
  variant?: "wide" | "side";
  onClose: () => void;
  children: JSX.Element;
}

/** A native modal dialog: the browser traps focus, closes on Esc and restores focus afterwards. */
export function Modal(props: Props) {
  let dialog!: HTMLDialogElement;
  let box!: HTMLDivElement;
  onMount(() => {
    dialog.showModal();
    (dialog.querySelector<HTMLElement>("[data-autofocus]") ?? box).focus();
  });
  onCleanup(() => dialog.close());

  return (
    <dialog
      ref={dialog}
      class={`modal ${props.variant ?? ""}`}
      aria-labelledby="modal-title"
      onCancel={(e) => {
        e.preventDefault();
        props.onClose();
      }}
      onPointerDown={(e) => {
        // The dialog's own box is all padding-free content, so a hit on the element is the backdrop.
        if (e.target === dialog) props.onClose();
      }}
    >
      <div class="modal-box" ref={box} tabindex="-1">
        <header class="modal-head">
          <h2 id="modal-title">{props.title}</h2>
          <button class="icon-btn" aria-label="Close" onClick={() => props.onClose()}>
            <IconClose size={16} />
          </button>
          {props.subtitle && <p>{props.subtitle}</p>}
        </header>
        {props.children}
      </div>
    </dialog>
  );
}
