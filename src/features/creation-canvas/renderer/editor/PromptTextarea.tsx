import { useEffect, useRef, useState } from 'react';
import type { JSX } from 'react';
import { Textarea } from '@/components/ui/textarea';

/**
 * 提示词输入框：输入法组合期间不让外部重渲染覆盖草稿。
 *
 * 为什么不直接用 value={data.prompt}：画布文档每次改动都会重渲染节点，
 * 中文输入法正在组合时若被旧值覆盖一次，IME 会把组合内容再提交一遍，
 * 表现就是「按一个逗号出现两个」。这里用本地草稿顶住，组合结束再与文档对齐。
 */
export function PromptTextarea({
  value,
  placeholder,
  maxLength,
  onCommit,
}: {
  value: string;
  placeholder: string;
  maxLength: number;
  onCommit: (next: string) => void;
}): JSX.Element {
  const [draft, setDraft] = useState(value);
  const composing = useRef(false);
  const focused = useRef(false);

  // 只有不在输入状态时才接受外部值（切换节点、撤销等），避免打断组合
  useEffect(() => {
    if (!focused.current && !composing.current) setDraft(value);
  }, [value]);

  return (
    <Textarea
      rows={5}
      maxLength={maxLength}
      value={draft}
      placeholder={placeholder}
      className="nodrag nowheel min-h-[140px] max-h-[320px] resize-y text-sm"
      onFocus={() => {
        focused.current = true;
        // 聚焦时以文档为准，防止拿着上一次编辑留下的草稿
        setDraft(value);
      }}
      onBlur={() => {
        focused.current = false;
        setDraft(value);
      }}
      onCompositionStart={() => {
        composing.current = true;
      }}
      onCompositionEnd={(event) => {
        composing.current = false;
        setDraft(event.currentTarget.value);
        onCommit(event.currentTarget.value);
      }}
      onChange={(event) => {
        setDraft(event.target.value);
        if (!composing.current) onCommit(event.target.value);
      }}
    />
  );
}
