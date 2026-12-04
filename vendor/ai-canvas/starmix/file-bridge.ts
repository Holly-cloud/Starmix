interface HostSaveInput {
  suggestedName: string;
  filePath?: string;
  fileUrl?: string;
  textOutput?: string;
}

interface HostSaveApi {
  saveOutput(input: HostSaveInput): Promise<string | null>;
}

function host(): HostSaveApi | undefined {
  return (window as unknown as { starmixCanvas?: HostSaveApi }).starmixCanvas;
}

export function hasStarmixSaveBridge(): boolean {
  return Boolean(host()?.saveOutput);
}

/** 上游「另存为」原本只认 Tauri；在 Electron 宿主里改走系统保存对话框。 */
export async function saveNodeOutputViaHost(input: HostSaveInput): Promise<string | null> {
  const api = host();
  if (!api?.saveOutput) throw new Error('当前环境没有保存桥');
  return api.saveOutput(input);
}
