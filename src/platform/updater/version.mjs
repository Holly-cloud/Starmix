// 四段发行号 a.b.c.r 映射为 a.b.(c+1)-0.hotfix.r：
// a.b.c < a.b.c.1 < a.b.c.2 < a.b.(c+1)，更新器仍只接收标准 SemVer。
const number = '(?:0|[1-9]\\d*)';
const revisionPattern = new RegExp('^(' + number + ')\\.(' + number + ')\\.(' + number + ')\\.([1-9]\\d*)$');
const internalPattern = new RegExp('^(' + number + ')\\.(' + number + ')\\.([1-9]\\d*)-0\\.hotfix\\.([1-9]\\d*)$');

export function updateVersion(version) {
  const match = revisionPattern.exec(version);
  if (!match) return version;
  return match[1] + '.' + match[2] + '.' + (BigInt(match[3]) + 1n) + '-0.hotfix.' + match[4];
}

export function releaseVersion(version) {
  const match = internalPattern.exec(version);
  if (!match) return version;
  return match[1] + '.' + match[2] + '.' + (BigInt(match[3]) - 1n) + '.' + match[4];
}
