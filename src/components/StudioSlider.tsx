import { useId } from 'react';

interface StudioSliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
  format?: (value: number) => string;
  disabled?: boolean;
}

export function StudioSlider({
  label,
  value,
  min,
  max,
  step,
  onChange,
  format,
  disabled = false,
}: StudioSliderProps) {
  const id = useId();
  const display = format ? format(value) : value.toFixed(2);

  return (
    <div className={`flex flex-col gap-0.5 min-w-0 ${disabled ? 'opacity-45' : ''}`}>
      <div className="flex items-center justify-between gap-2 text-[11px] leading-tight">
        <label htmlFor={id} className="text-[#b8c1cf] truncate whitespace-nowrap">
          {label}
        </label>
        <span className="font-mono tabular-nums text-[#edf0f5] shrink-0">
          {display}
        </span>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        className="studio-slider"
      />
    </div>
  );
}
