// 迁移策略：哪些迁移会删掉个人数据，以及它们是否还在等待执行。
//
// 已应用的迁移不能回改；这份清单是外部标记，用来在升级时挡住静默清空。
// 新增破坏性迁移时，把文件名登记到这里，并改成用户确认后才执行。

export const DESTRUCTIVE_MIGRATIONS = new Set(['0032_storyboard_format_v2.sql']);

/**
 * @param {string[]} files 迁移目录里的文件名
 * @param {Set<string>} appliedVersions 已应用的版本号（文件名下划线前的部分）
 * @returns {string[]} 尚未执行、且会删除个人数据的迁移
 */
export function pendingDestructiveMigrations(files, appliedVersions) {
  return files.filter((file) => !appliedVersions.has(file.split('_')[0]) && DESTRUCTIVE_MIGRATIONS.has(file));
}
