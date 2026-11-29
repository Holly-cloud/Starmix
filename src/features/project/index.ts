// 文域（项目）门面：项目、集、导入与查询。
// 域外（src/main、src/qa 等）只 import 这里，不 import main/ 下的实现。
export { listEpisodes, listProjects, schemaStats } from './main/queries';
export { createProject, deleteProject, renameProject, updateProjectDefaults } from './main/projects';
export { getEpisodeDetail, saveEpisodeScript } from './main/episodes';
export { applyImport, parseDraft, planImport } from './main/importer';
