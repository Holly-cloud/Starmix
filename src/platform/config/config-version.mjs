// 配置文件的版本闸门。
//
// 旧版应用读到新版配置时，不能把不认识的字段丢掉再写回去。
// 规则：版本高于当前支持值时只读启动，拒绝任何写入；版本字段变更时必须同步提升版本号。

export const SUPPORTED_CONFIG_VERSION = 2;

/**
 * @param {unknown} raw
 * @returns {{ tooNew: boolean, version: number | null, message: string }}
 */
export function configVersionProblem(raw) {
  if (!raw || typeof raw !== 'object') return { tooNew: false, version: null, message: '' };
  const value = /** @type {{ version?: unknown }} */ (raw).version;
  if (value === null || value === undefined || value === '') {
    return { tooNew: false, version: null, message: '' };
  }
  const version = Number(value);
  if (!Number.isFinite(version)) return { tooNew: false, version: null, message: '' };
  if (version > SUPPORTED_CONFIG_VERSION) {
    return {
      tooNew: true,
      version,
      message: `配置由更新版本的 Starmix 创建（版本 ${version}，当前支持 ${SUPPORTED_CONFIG_VERSION}），已拒绝写入。请先升级应用。`,
    };
  }
  return { tooNew: false, version, message: '' };
}
