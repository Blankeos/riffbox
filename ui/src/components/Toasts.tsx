import { For } from "solid-js";

export interface ToastItem {
  id: number;
  text: string;
  kind: "info" | "success" | "error";
}

export function Toasts(props: { items: ToastItem[] }) {
  return (
    <div class="toasts" role="status">
      <For each={props.items}>{(t) => <div class={`toast ${t.kind}`}>{t.text}</div>}</For>
    </div>
  );
}
