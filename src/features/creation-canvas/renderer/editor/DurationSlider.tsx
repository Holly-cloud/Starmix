import type { JSX } from 'react';
import { Timer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';

/**
 * 视频时长滑块：1 秒到模型上限，整数。
 *
 * 不设预设档位——模型能跑几秒就滑到几秒；1080p 这类按分辨率收紧的上限
 * 由 max 直接体现，滑不到的地方不是藏起来，而是根本到不了。
 */
export function DurationSlider({
  seconds,
  max,
  min = 1,
  note = null,
  onChange,
}: {
  seconds: number;
  max: number;
  min?: number;
  /** 上限被收紧的原因，如「1080p 最多 10 秒」 */
  note?: string | null;
  onChange: (seconds: number) => void;
}): JSX.Element {
  const value = Math.min(Math.max(seconds, min), max);
  const span = Math.max(1, max - min);
  const percent = Math.round(((value - min) / span) * 100);
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="nodrag h-7 shrink-0 gap-1 px-1.5 text-[11px] font-normal text-muted-foreground hover:text-foreground"
          title="视频时长"
        >
          <Timer className="size-3.5 shrink-0" />
          <span className="tabular-nums">{value} 秒</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" side="top" sideOffset={8} className="w-56">
        <div className="flex items-baseline justify-between px-2 py-1">
          <span className="text-[11px] text-muted-foreground">时长</span>
          <span className="text-xs tabular-nums">
            {value} / {max} 秒
          </span>
        </div>
        <div className="px-2 pb-2 pt-1">
          <input
            type="range"
            aria-label="视频时长"
            min={min}
            max={max}
            step={1}
            value={value}
            className="creation-range nodrag w-full"
            style={{
              background: `linear-gradient(to right, var(--primary) ${percent}%, var(--muted) ${percent}%)`,
            }}
            onChange={(event) => onChange(Number(event.target.value))}
          />
          <div className="mt-1 flex justify-between text-[10.5px] tabular-nums text-muted-foreground">
            <span>{min} 秒</span>
            <span>{max} 秒</span>
          </div>
        </div>
        {note && <p className="px-2 pb-1.5 text-[11px] text-muted-foreground">{note}</p>}
      </PopoverContent>
    </Popover>
  );
}
