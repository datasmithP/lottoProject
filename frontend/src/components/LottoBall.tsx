import React from 'react';

interface LottoBallProps {
  number: number;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  isBonus?: boolean;
  highlight?: boolean;
}

export function getBallColorClasses(num: number): string {
  if (num <= 10) return 'bg-amber-400 text-slate-950 border-amber-300';
  if (num <= 20) return 'bg-sky-500 text-white border-sky-300';
  if (num <= 30) return 'bg-rose-500 text-white border-rose-300';
  if (num <= 40) return 'bg-slate-500 text-white border-slate-300';
  return 'bg-emerald-500 text-slate-950 border-emerald-300';
}

const SIZE_CLASSES: Record<NonNullable<LottoBallProps['size']>, string> = {
  xs: 'w-6 h-6 text-[11px]',
  sm: 'w-7 h-7 text-xs',
  md: 'w-9 h-9 text-sm',
  lg: 'w-11 h-11 text-base',
};

export const LottoBall: React.FC<LottoBallProps> = ({
  number,
  size = 'md',
  isBonus = false,
  highlight = false,
}) => {
  return (
    <span
      className={[
        'inline-flex items-center justify-center rounded-full font-bold font-mono shadow-sm border select-none shrink-0',
        SIZE_CLASSES[size],
        getBallColorClasses(number),
        isBonus ? 'ring-2 ring-violet-400 ring-offset-2 ring-offset-slate-900' : '',
        highlight ? 'ring-2 ring-white scale-105' : '',
      ].join(' ')}
      title={isBonus ? `보너스 번호 ${number}` : `번호 ${number}`}
    >
      {number}
    </span>
  );
};
