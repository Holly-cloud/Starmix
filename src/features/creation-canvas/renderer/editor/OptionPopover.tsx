import { useState } from 'react';
import type { JSX } from 'react';
import type { LucideIcon } from 'lucide-react';
import { Check } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';

export interface PopoverOption {
  value: string;
  label: string;
  /** 该模型不支持时置灰；disabled 的项仍显示，避免让人以为选项没了 */
  disabled?: boolean;
  /** 置灰的原因，鼠标悬停可见 */
  hint?: string;
}

/**
 * 底部图标栏里的单选参数：图标 + 当前值，点开是一列选项。
 *
 * 比例、尺寸、分辨率、服务与模型都用它。选完自动收起——参数栏本来就是一排开关，
 * 选完还开着只会挡住下一个要点的图标。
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
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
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
            aria-disabled={option.disabled || undefined}
            disabled={option.disabled}
            title={option.hint}
            className={cn(
              'flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs hover:bg-surface-hover hover:text-surface-hover-foreground',
              option.value === value && 'bg-surface-hover/60',
              option.disabled && 'cursor-not-allowed opacity-50 hover:bg-transparent hover:text-inherit',
            )}
            onClick={() => {
              if (option.disabled) return;
              onSelect(option.value);
              setOpen(false);
            }}
          >
            <span className="min-w-0 flex-1 truncate">{option.label}</span>
            {option.value === value && <Check className="size-3.5 shrink-0" />}
          </button>
        ))}
      </PopoverContent>
    </Popover>
  );
}
