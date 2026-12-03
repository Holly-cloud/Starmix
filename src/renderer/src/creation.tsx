import { StrictMode, useEffect, useState } from 'react';
import type { JSX } from 'react';
import { createRoot } from 'react-dom/client';
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { CreationCanvasWindow } from '../../features/creation-canvas/renderer/window/CreationCanvasWindow';
import './theme.css';
import '../../features/creation-canvas/renderer/styles/canvas-window.css';

const initialProjectId = new URLSearchParams(window.location.search).get('projectId') ?? '';

function WindowMessage({ title, description }: { title: string; description: string }): JSX.Element {
  return (
    <div className="flex h-screen items-center justify-center bg-background p-8">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>{title}</CardTitle>
          <CardDescription>{description}</CardDescription>
        </CardHeader>
      </Card>
    </div>
  );
}

function CreationWindowRoot(): JSX.Element {
  const [projectId, setProjectId] = useState(initialProjectId);
  const [projectName, setProjectName] = useState('');

  useEffect(
    () =>
      window.starmix.onCreationCanvasWindowProject((next) => {
        setProjectId((current) => (current === next ? current : next));
      }),
    [],
  );

  useEffect(() => {
    if (!projectId) return undefined;
    let cancelled = false;
    window.starmix
      .listProjects()
      .then((projects) => {
        if (!cancelled) setProjectName(projects.find((item) => item.id === projectId)?.name ?? '项目');
      })
      .catch(() => {
        if (!cancelled) setProjectName('项目');
      });
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  useEffect(() => {
    document.title = projectName ? `${projectName} · 创作画布` : '创作画布';
  }, [projectName]);

  if (!projectId) {
    return <WindowMessage title="没有指定项目" description="请从主窗口的项目里重新打开创作画布。" />;
  }

  return <CreationCanvasWindow key={projectId} projectId={projectId} projectName={projectName || '项目'} />;
}

const container = document.getElementById('root');
if (!container) throw new Error('找不到 #root 挂载点');

createRoot(container).render(
  <StrictMode>
    <CreationWindowRoot />
  </StrictMode>,
);
