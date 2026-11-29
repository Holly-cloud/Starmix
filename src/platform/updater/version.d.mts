/** 将用户批准的四段发行号转换为更新器可比较的 SemVer；其他版本原样返回。 */
export function updateVersion(version: string): string;
/** 将内部修订版 SemVer 转回界面与安装包使用的发行号。 */
export function releaseVersion(version: string): string;
