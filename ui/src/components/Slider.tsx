import type { JSX } from "solid-js";

interface Props extends Omit<JSX.InputHTMLAttributes<HTMLInputElement>, "value" | "min" | "max" | "onInput"> {
  min: number;
  max: number;
  value: number;
  onInput: (value: number) => void;
}

/** Range input that exposes its fill as `--fill` for the track. */
export function Range(props: Props) {
  return (
    <input
      {...props}
      type="range"
      onInput={(e) => props.onInput(Number(e.currentTarget.value))}
      style={{ "--fill": `${((props.value - props.min) / (props.max - props.min)) * 100}%` }}
    />
  );
}

export function Slider(props: Props & { label: string; display: string }) {
  return (
    <label class="slider">
      <span>{props.label}</span>
      <output>{props.display}</output>
      <Range
        min={props.min}
        max={props.max}
        step={props.step ?? 0.01}
        value={props.value}
        aria-valuetext={props.display}
        onInput={props.onInput}
        onChange={props.onChange}
      />
    </label>
  );
}
