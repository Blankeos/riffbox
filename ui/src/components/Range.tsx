import type { JSX } from "solid-js";

/** Native range input with a CSS custom property for the filled-track percentage. */
export function Range(props: JSX.InputHTMLAttributes<HTMLInputElement>) {
  const pct = () => {
    const min = Number(props.min ?? 0);
    const max = Number(props.max ?? 100);
    const value = Number(props.value ?? min);
    if (!Number.isFinite(value) || !Number.isFinite(min) || !Number.isFinite(max) || max <= min) {
      return 0;
    }
    return Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100));
  };
  return (
    <input
      {...props}
      type="range"
      style={{
        ...(props.style as Record<string, string> | undefined),
        "--p": `${pct()}%`,
      }}
    />
  );
}
