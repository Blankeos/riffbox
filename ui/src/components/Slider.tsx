import type { JSX } from "solid-js";

interface Props extends Omit<JSX.InputHTMLAttributes<HTMLInputElement>, "value" | "min" | "max" | "onInput"> {
  min: number;
  max: number;
  value: number;
  /** Where the fill starts, for two-sided controls like pan. Defaults to `min`. */
  origin?: number;
  onInput: (value: number) => void;
}

/** Range input that exposes its filled part as `--from` and `--to`. */
export function Range(props: Props) {
  const at = (v: number) => `${((v - props.min) / (props.max - props.min)) * 100}%`;
  const origin = () => props.origin ?? props.min;
  return (
    <input
      {...props}
      type="range"
      onInput={(e) => props.onInput(Number(e.currentTarget.value))}
      classList={{ centered: props.origin !== undefined }}
      style={{ "--from": at(Math.min(origin(), props.value)), "--to": at(Math.max(origin(), props.value)) }}
    />
  );
}

export function Slider(props: Props & { label: string; display: string }) {
  return (
    // Not a <label>: it would name the <output>, which comes first, instead of the slider.
    <div class="slider">
      <span>{props.label}</span>
      <output>{props.display}</output>
      <Range
        min={props.min}
        max={props.max}
        step={props.step ?? 0.01}
        value={props.value}
        origin={props.origin}
        aria-label={props.label}
        aria-valuetext={props.display}
        onInput={props.onInput}
        onChange={props.onChange}
      />
    </div>
  );
}
