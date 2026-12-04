/**
 * 画布里的粘贴 / 拖入媒体在落盘前只存在于内存（data: 或 blob: 地址）。
 * 宿主把这些内容接过来写成媒体文件，画布保存时才能把地址换成 starmix-media://。
 */

export interface InlineMediaWriteRequest {
  /** 画布文档 id；只作目录名 */
  projectId: string;
  /** 内容摘要（sha256 hex） */
  digest: string;
  /** 媒体类型，如 image/png */
  mimeType: string;
  bytes: Uint8Array;
}

export interface InlineMediaWriteResult {
  /** 媒体相对 media 根目录的路径 */
  filePath: string;
  /** starmix-media:// 地址 */
  fileUrl: string;
}

interface StarmixInlineMediaHost {
  saveInlineMedia?: (input: {
    projectId: string;
    digest: string;
    mimeType: string;
    bytes: Uint8Array;
  }) => Promise<InlineMediaWriteResult>;
}

function host(): StarmixInlineMediaHost | undefined {
  return (window as unknown as { starmixCanvas?: StarmixInlineMediaHost }).starmixCanvas;
}

/** 同一份内容只写一次；后续保存直接复用已写好的地址。 */
const writtenByDigest = new Map<string, Promise<InlineMediaWriteResult>>();

export async function saveInlineMediaThroughHost(request: InlineMediaWriteRequest): Promise<InlineMediaWriteResult> {
  const api = host();
  if (!api?.saveInlineMedia) throw new Error('当前环境没有内联媒体写入桥');
  const key = `${request.projectId}:${request.digest}`;
  const cached = writtenByDigest.get(key);
  if (cached) return cached;
  const pending = api.saveInlineMedia({
    projectId: request.projectId,
    digest: request.digest,
    mimeType: request.mimeType,
    bytes: request.bytes,
  });
  writtenByDigest.set(key, pending);
  try {
    return await pending;
  } catch (error) {
    writtenByDigest.delete(key);
    throw error;
  }
}

/** 宿主没有写入桥时返回 undefined，调用方据此保留「不能写内联媒体」的失败语义。 */
export function hostInlineMediaWriter(projectId: string):
  ((request: { bytes: Uint8Array; digest: string; mimeType: string }) => Promise<InlineMediaWriteResult>) | undefined {
  if (!host()?.saveInlineMedia) return undefined;
  return (request) => saveInlineMediaThroughHost({ projectId, ...request });
}
