import { For } from "solid-js";

export interface ToastItem {
  id: number;
  text: string;
  kind: "info" | "success" | "error";
}

export function Toasts(props: { items: ToastItem[] }) {
  return (
    <div class="toast-stack" role="status" aria-live="polite">
      <For each={props.items}>
        {(t) => (
          <div class={`toast ${t.kind}`}>
            <span class="dot-t" aria-hidden="true" />
            <span>{t.text}</span>
          </div>
        )}
      </For>
    </div>
  );
}
