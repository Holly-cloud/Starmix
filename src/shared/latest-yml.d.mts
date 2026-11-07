/** latest.yml 的唯一实现（打包脚本与主进程共用） */

export interface LatestYmlResult {
  /** 写进 latest.yml 的安装包文件名 */
  file: string;
  /** 更新器使用的 SemVer，四段发行号会转换 */
  version: string;
  size: number;
  blockMapSize: number | null;
}

/** 从安装包文件名读版本号；读不出返回 null */
export function versionFromName(name: string): string | null;

/** 目录里该给谁写 latest.yml：优先版本号对得上，否则取最新改过的 */
export function pickInstaller(dir: string, want?: string | null): string | null;

/** 文件的 sha512（base64） */
export function sha512Base64(file: string): Promise<string>;

/** 在 dir 里写 latest.yml；目录里没有安装包时抛错 */
export function writeLatestYml(dir: string, want?: string | null): Promise<LatestYmlResult>;
