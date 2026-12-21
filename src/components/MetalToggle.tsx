import type { MetalType } from '../types/models';

interface MetalToggleProps {
  value: MetalType;
  onChange: (metal: MetalType) => void;
  ariaLabel?: string;
  size?: 'sm' | 'md';
}

export function MetalToggle({
  value,
  onChange,
  ariaLabel = 'Select metal type',
  size = 'md',
}: MetalToggleProps) {
  const padClass = size === 'sm' ? 'px-3.5 py-1.5 text-xs min-h-[38px]' : 'px-4 py-2 text-sm min-h-[44px]';

  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className="inline-flex items-center p-1 rounded-xl bg-slate-200/75 border border-slate-200 shrink-0"
    >
      <button
        type="button"
        aria-pressed={value === 'GOLD'}
        onClick={() => onChange('GOLD')}
        className={`${padClass} rounded-lg font-medium whitespace-nowrap shrink-0 transition-colors ${
          value === 'GOLD'
            ? 'bg-[#8A5D0F] text-white shadow-xs'
            : 'text-slate-700 hover:text-slate-950'
        }`}
      >
        Gold
      </button>
      <button
        type="button"
        aria-pressed={value === 'SILVER'}
        onClick={() => onChange('SILVER')}
        className={`${padClass} rounded-lg font-medium whitespace-nowrap shrink-0 transition-colors ${
          value === 'SILVER'
            ? 'bg-[#334155] text-white shadow-xs'
            : 'text-slate-700 hover:text-slate-950'
        }`}
      >
        Silver
      </button>
    </div>
  );
}
