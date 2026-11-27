import type { JSX } from 'react';
import type { LucideIcon } from 'lucide-react';
import { Check } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';

export interface PopoverOption {
  value: string;
  label: string;
}

/**
 * 底部图标栏里的单选参数：图标 + 当前值，点开是一列选项。
 *
 * 比例、尺寸、时长、分辨率、生成服务都用它，避免为每种参数各写一份弹层。
 */
export function OptionPopover({
  icon: Icon,
  label,
  value,
  display,
  options,
  onSelect,
  align = 'start',
}: {
  icon: LucideIcon;
  label: string;
  value: string;
  display: string;
  options: PopoverOption[];
  onSelect: (value: string) => void;
  align?: 'start' | 'center' | 'end';
}): JSX.Element {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="nodrag h-7 shrink-0 gap-1 px-1.5 text-[11px] font-normal text-muted-foreground hover:text-foreground"
          title={label}
        >
          <Icon className="size-3.5 shrink-0" />
          <span className="max-w-[76px] truncate">{display}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align={align} side="top" sideOffset={8} className="w-52">
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            role="menuitemradio"
            aria-checked={option.value === value}
            className={cn(
              'flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs hover:bg-accent hover:text-accent-foreground',
              option.value === value && 'bg-accent/60',
            )}
            onClick={() => onSelect(option.value)}
          >
            <span className="min-w-0 flex-1 truncate">{option.label}</span>
            {option.value === value && <Check className="size-3.5 shrink-0" />}
          </button>
        ))}
      </PopoverContent>
    </Popover>
  );
}
