import type { JSX } from 'react';
import { Trash2 } from 'lucide-react';
import type { EdgeProps, EdgeTypes } from '@xyflow/react';
import { Button } from '@/components/ui/button';
import { ButtonEdge } from '../components/button-edge';
import { useCreationCanvas } from '../CreationCanvasContext';

export function CreationEdge(props: EdgeProps): JSX.Element {
  const actions = useCreationCanvas();

  return (
    <ButtonEdge {...props}>
      <Button
        variant={props.selected ? 'default' : 'secondary'}
        size="icon"
        className="size-6 rounded-full shadow-sm"
        aria-label="删除连线"
        title="删除连线"
        onClick={(event) => {
          event.stopPropagation();
          actions.removeEdge(props.id);
        }}
      >
        <Trash2 className="size-3" />
      </Button>
    </ButtonEdge>
  );
}

/** 模块级常量：React Flow 要求 edgeTypes 引用稳定 */
export const edgeTypes: EdgeTypes = { creation: CreationEdge };
