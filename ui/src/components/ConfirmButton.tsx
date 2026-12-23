import { createSignal, onCleanup, type JSX } from "solid-js";

interface Props {
  class: string;
  label: string;
  confirmLabel: string;
  disabled?: boolean;
  onConfirm: () => void;
  children: JSX.Element;
}

/** Asks once in place: the first press swaps in `confirmLabel`, a second within 3 s confirms. */
export function ConfirmButton(props: Props) {
  const [armed, setArmed] = createSignal(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const disarm = () => {
    clearTimeout(timer);
    setArmed(false);
  };
  onCleanup(() => clearTimeout(timer));

  return (
    <button
      type="button"
      class={armed() ? "btn small danger" : props.class}
      aria-label={armed() ? undefined : props.label}
      title={armed() ? undefined : props.label}
      disabled={props.disabled}
      onBlur={disarm}
      onClick={() => {
        if (armed()) {
          disarm();
          props.onConfirm();
        } else {
          setArmed(true);
          timer = setTimeout(disarm, 3000);
        }
      }}
    >
      {armed() ? props.confirmLabel : props.children}
    </button>
  );
}
