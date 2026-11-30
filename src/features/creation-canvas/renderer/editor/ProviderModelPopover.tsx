import { useState } from 'react';
import type { JSX } from 'react';
import { Check, Cpu } from 'lucide-react';
import type { ProviderView } from '../../../../platform/contract';
import { knownVideoModels } from '../../../../platform/video/models.mjs';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';

/**
 * 「服务与模型」：上面选服务，下面选模型。
 *
 * 模型是节点级的——同一个服务可以出不同模型，切换只影响当前节点；
 * 不选模型就跟随服务里填的那个名字。
 */
export function ProviderModelPopover({
  providers,
  providerId,
  model,
  backend,
  workflow = false,
  onSelectProvider,
  onSelectModel,
}: {
  providers: ProviderView[];
  providerId: string | null;
  model: string | null;
  /** 当前生效的后端：模型清单只列这个后端能用的模型，避免跨服务误选 */
  backend: string;
  /** 本地 ComfyUI：没有模型可挑，也不该显示节点里残留的模型名 */
  workflow?: boolean;
  onSelectProvider: (value: string | null) => void;
  onSelectModel: (value: string | null) => void;
}): JSX.Element {
  const [open, setOpen] = useState(false);
  const provider = providers.find((item) => item.id === providerId) ?? null;
  const models = knownVideoModels(backend);
  const current = models.find((item) => item.id === model) ?? null;
  const display = workflow
    ? provider?.name || '本地 ComfyUI'
    : current?.label ?? (provider?.model || provider?.name || '默认服务');

  const row =
    'flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs hover:bg-accent hover:text-accent-foreground';

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="nodrag h-7 shrink-0 gap-1 px-1.5 text-[11px] font-normal text-muted-foreground hover:text-foreground"
          title="服务与模型"
        >
          <Cpu className="size-3.5 shrink-0" />
          <span className="max-w-[86px] truncate">{display}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="center" side="top" sideOffset={8} className="w-60">
        <p className="px-2 py-1 text-[11px] text-muted-foreground">服务</p>
        <button
          type="button"
          role="menuitemradio"
          aria-checked={providerId === null}
          className={cn(row, providerId === null && 'bg-accent/60')}
          onClick={() => { onSelectProvider(null); setOpen(false); }}
        >
          <span className="min-w-0 flex-1 truncate">默认服务</span>
          {providerId === null && <Check className="size-3.5 shrink-0" />}
        </button>
        {providers.map((item) => (
          <button
            key={item.id}
            type="button"
            role="menuitemradio"
            aria-checked={providerId === item.id}
            className={cn(row, providerId === item.id && 'bg-accent/60')}
            onClick={() => { onSelectProvider(item.id); setOpen(false); }}
          >
            <span className="min-w-0 flex-1 truncate">
              {item.name}
              {item.model ? ` · ${item.model}` : ''}
            </span>
            {providerId === item.id && <Check className="size-3.5 shrink-0" />}
          </button>
        ))}

        {!workflow && <div className="my-1 h-px bg-border" />}
        {!workflow && <p className="px-2 py-1 text-[11px] text-muted-foreground">模型</p>}
        {!workflow && (
          <>
            <button
              type="button"
              role="menuitemradio"
              aria-checked={model === null}
              className={cn(row, model === null && 'bg-accent/60')}
              onClick={() => { onSelectModel(null); setOpen(false); }}
            >
              <span className="min-w-0 flex-1 truncate">跟随服务</span>
              {model === null && <Check className="size-3.5 shrink-0" />}
            </button>
            {models.map((item) => (
              <button
                key={item.id}
                type="button"
                role="menuitemradio"
                aria-checked={model === item.id}
                className={cn(row, model === item.id && 'bg-accent/60')}
                onClick={() => { onSelectModel(item.id); setOpen(false); }}
              >
                <span className="min-w-0 flex-1 truncate">{item.label}</span>
                {model === item.id && <Check className="size-3.5 shrink-0" />}
              </button>
            ))}
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}
