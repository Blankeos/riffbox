import { createSignal, onMount } from "solid-js";

interface Props {
  onCreate: (name: string) => Promise<boolean>;
  onClose: () => void;
}

export function NewDraftForm(props: Props) {
  const [name, setName] = createSignal("");
  const [busy, setBusy] = createSignal(false);
  let input!: HTMLInputElement;
  onMount(() => input.focus());

  const submit = async (e: SubmitEvent) => {
    e.preventDefault();
    if (!name().trim() || busy()) return;
    setBusy(true);
    const created = await props.onCreate(name());
    setBusy(false);
    if (created) props.onClose();
  };

  return (
    <form
      class="new-draft"
      onSubmit={(e) => void submit(e)}
      on:keydown={(e) => {
        if (e.key !== "Escape") return;
        e.stopPropagation();
        props.onClose();
      }}
    >
      <input
        ref={input}
        class="field"
        aria-label="Draft name"
        placeholder="Draft name"
        maxlength="48"
        spellcheck={false}
        autocomplete="off"
        autocapitalize="none"
        value={name()}
        onInput={(e) => setName(e.currentTarget.value)}
      />
      <button class="btn primary" type="submit" disabled={busy() || !name().trim()}>
        Create
      </button>
      <button class="btn ghost" type="button" onClick={() => props.onClose()}>
        Cancel
      </button>
    </form>
  );
}
