// 实际 AssetWorkspace 的 Electron 界面检查；使用内存 API，不加载真实数据库或调用模型。
import { build } from 'vite';
import react from '@vitejs/plugin-react';
import electron from 'electron';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import path from 'node:path';
const root = process.cwd();
const tmpRoot = path.join(root, '.tmp'); mkdirSync(tmpRoot, { recursive: true });
const scratch = mkdtempSync(path.join(tmpRoot, 'asset-style-ui-'));
const file = name => path.join(scratch, name);
const src = name => path.join(root, name).replaceAll('\\', '/');
writeFileSync(file('entry.tsx'), `
import React from 'react';import{createRoot}from'react-dom/client';
import{AssetWorkspace}from${JSON.stringify(src('src/features/assets/renderer/AssetWorkspace.tsx'))};
import{normalizeAssetStyle,composeAssetStyle,isAssetStyleConfigured,assetPromptContent}from${JSON.stringify(src('src/features/assets/generate/main/style-core.mjs'))};
import{buildAssetImagePrompt}from${JSON.stringify(src('src/features/assets/generate/main/image-prompt.mjs'))};
import${JSON.stringify(src('src/renderer/src/theme.css'))};
import${JSON.stringify(src('src/renderer/src/styles.css'))};
let profile=normalizeAssetStyle(),hash='';
const style=()=>({profile,hash,configured:isAssetStyleConfigured(profile),prompt:composeAssetStyle(profile)});
const img='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="480" height="270"><rect width="480" height="270" fill="#e2e5e4"/><circle cx="240" cy="78" r="30" fill="#697d7c"/><path d="M190 118 Q240 100 290 118 L310 250 L170 250 Z" fill="#697d7c"/><text x="20" y="30" fill="#334">模拟参考图</text></svg>');
const asset={id:'hero',type:'character',name:'陆景行',aliases:[],coverUrl:img,description:'黑发，青灰色长衫，朴素布带。',versionCount:1,imageCount:7,isLocked:false,stale:false,originEpisodeId:'ep8'};
const version={id:'v1',label:'书院常服',seq:1,description:asset.description,genPrompt:'black hair, blue gray robe, cinematic portrait',contentHash:'original',isLocked:false,promptVersion:null,imageCount:7,staleImages:0};
const images=Array.from({length:7},(_,i)=>({id:'legacy_'+i,versionId:'v1',versionLabel:'书院常服',brief:'',role:'sheet',url:img+'#'+i,filePath:'fixture.svg',isPrimary:i===0,createdAt:Date.now(),stale:false,styleStatus:'unconfigured'}));
const image=images[0];
const detail=()=>({...asset,settingNote:'',sourceQuote:'陆景行身着青灰长衫，走进书院。',promptVersion:null,activeVersionId:'v1',updatedAt:Date.now(),versions:[version],images:[...images].sort((a,b)=>Number(b.isPrimary)-Number(a.isPrimary))});
window.__generated=0;window.__previews=0;window.__expire=false;
window.starmix={
 listAssets:async()=>[asset],listMissingAssets:async()=>[],getAssetDetail:async()=>detail(),getProjectAssetStyle:async()=>style(),getAssetSourceState:async()=>({sourceKind:'screenplay',ready:true,reason:null,label:'原文'}),getScreenplay:async()=>({episodeId:'ep8',text:'第一集原文。',hash:'qa',promptVersion:null,updatedAt:null,outdated:false,stats:{scenes:0,dialogueLines:0,dialogueChars:0,actionChars:0,dialogueRatio:0,avgLineChars:0,longestLineChars:0}}),
 updateProjectAssetStyle:async(id,p,expected)=>{if(expected!==hash)throw Error('项目风格已被修改，请重新载入后核对');profile=p;hash='style_'+Date.now();image.styleStatus='unverified';image.stale=true;version.staleImages=images.length;return style()},
 updateAssetVersion:async(id,v)=>{if(v.promptSourceFingerprint&&window.__staleDraft)throw Error('资产、原文、同类资产或全局风格已变化，请重新展开提示词后再保存');window.__savedPromptFingerprint=v.promptSourceFingerprint;Object.assign(version,v,{contentHash:'edited'});},
 previewAssetImage:async(id,mode)=>{window.__previews++;const prompt=buildAssetImagePrompt('character',asset.name,version.description,version.genPrompt,mode,profile);window.__previewPrompt=prompt;return{filteredStyleHints:assetPromptContent(version.genPrompt).removed,versionId:id,mode,prompt,aspectRatio:mode==='portrait'?'3:4':'16:9',imageRole:mode==='portrait'?'front':'sheet',style:style(),fingerprint:hash+'_'+mode+'_'+version.contentHash}},
 generateAssetImage:async(id,mode,fp)=>{if(window.__expire)throw Error('资产或全局风格已变化，请重新预览后生成');if(fp!==hash+'_'+mode+'_'+version.contentHash)throw Error('预览无效');if(window.__deferGenerate)return await new Promise(resolve=>{window.__releaseGenerate=()=>{window.__generated++;window.__submission={id,mode,fp};resolve(detail())}});window.__generated++;window.__submission={id,mode,fp};return detail()},
 prepareAssetPromptDraft:async(id,allow)=>{window.__allowDesign=allow;const draft={versionId:id,assetName:asset.name,assetType:'character',sourceFingerprint:'source_fingerprint',promptVersion:'asset-prompt@test',episodeTitle:'第8集 · 书院',
 evidence:[{id:'description',kind:'description',label:'当前描述',text:version.description},{id:'source_1',kind:'excerpt',label:'原文片段',text:'陆景行身着青灰长衫，走进书院。'}],
 peers:[{id:'peer_1',name:'张铁柱',label:'书院常服',description:'肩背宽厚，脸部轮廓短而宽，头发束得紧实。',genPrompt:null}],
 details:[{id:'detail_1',dimension:'identity',label:'身份与整体轮廓',description:'保留青灰长衫和朴素布带形成的整体轮廓，衣袖的已有磨损仅表现于资料明确的位置。',evidenceIds:['description']},{id:'detail_2',dimension:'hair',label:'发型与外被',description:'黑发的前侧轮廓与背面发量保持一致，不移用同类角色的发式。',evidenceIds:['description']}],
 designs:allow?[{id:'design_1',dimension:'head',label:'面部与识别结构',description:'较长的脸部轮廓，平缓的眉峰与收窄的下颌形成克制的识别组合。',reason:'原文未锁定面部形态，可与张铁柱较短较宽的轮廓区别；不改变身份或服装。'},{id:'design_2',dimension:'material',label:'材质与配色',description:'现有青灰衣料使用低光泽、细密织纹，配色保持不变。',reason:'只细化已有衣料表面，不增添挂饰和纹章。'}]:[],
 unresolved:['年龄与具体面部结构缺少明确原文依据，不能冒充剧情事实。'],warnings:[],prompt:'基于资料展开的视觉细节'};
 if(window.__deferPrompt)return await new Promise(resolve=>{window.__finishPrompt=()=>resolve(draft)});return draft;},renameAsset:async()=>{},setPrimaryAssetImage:async(id)=>{window.__primary=id;images.forEach(i=>{i.isPrimary=i.id===id})},setActiveAssetVersion:async(assetId,versionId)=>{window.__activeVersion=versionId},extractAssets:async()=>({created:0,skipped:[],promptVersion:'asset-extract@test',unmatched:[]}),
 previewAssetExtraction:async()=>({token:'cover_1',promptVersion:'asset-extract@test',candidates:[{name:'陆景行',type:'character',isGroup:false,description:'当前造型的重新提取描述，保留黑发与青灰长衫。',genPrompt:null,sourceQuote:null},{name:'新角色',type:'character',isGroup:true,description:'群像角色的新描述，统一青灰制服。',genPrompt:null,sourceQuote:null}],existing:[{assetId:'hero',name:'陆景行',type:'character',isGroup:false,versionCount:1,imageCount:1,originEpisodeId:'ep8',referenced:true,sameName:true}],skipped:[]}),
 applyAssetExtraction:async(token,keep)=>{window.__cover={token,keep};return{created:1,removed:0,kept:keep.length,skipped:[]}},
};
createRoot(document.getElementById('root')!).render(<main style={{padding:24,height:'100vh',boxSizing:'border-box'}}><AssetWorkspace projectId="project" episodeId="ep8" onOpenSettings={()=>{}}/></main>);
`);
async function runQa(options) {
  const { app, BrowserWindow } = require('electron');
  const assert = require('node:assert/strict');
  const fs = require('node:fs');
  app.setPath('userData', options.profile);
  await app.whenReady();
  const win = new BrowserWindow({ width: 1440, height: 1100, show: false, webPreferences: { contextIsolation: true, sandbox: true, backgroundThrottling: false } });
  win.showInactive();
  const js = async code => { try { return await win.webContents.executeJavaScript(code, true); } catch (error) { throw Error(code + ': ' + error.message); } };
  win.webContents.on('console-message', event => { if (event.level === 'error') console.error(event.message); });
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
  const until = async expression => { for (let i = 0; i < 100; i++) { if (await js(expression)) return; await delay(35); } throw Error('等待界面超时：' + expression); };
  const click = async label => { await js(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(label)});if(!b||b.disabled)throw Error('按钮不可用:'+${JSON.stringify(label)});b.click()})()`); await delay(60); };
  const shot = async (file) => {
    // 锁屏或桌面不可合成时拿不到画面：截图只是留档，不该把断言拖下水
    try { fs.writeFileSync(file, (await win.webContents.capturePage()).toPNG()); }
    catch (error) { console.warn('截图失败（不影响断言）：' + error.message); }
  };
  const edit = (label, value) => js(`(()=>{const e=document.querySelector('[aria-label="${label}"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('input',{bubbles:true}))})()`);
  try {
    await win.loadFile(options.html);
    // 详情默认收起：先选一个资产，主图台与生成入口才出现
    await until('Boolean(document.querySelector(".assetitem"))');
    await js('document.querySelector(".assetitem").click()');
    await until('Boolean(document.querySelector(".thumb--gen"))');
    await delay(200);
    await shot(options.collapsedShot);
    // 右栏默认收成图标列，先展开「造型与文字」再做后续编辑断言
    await js('document.querySelector(".detailrail__btn").click()');
    await delay(200);

    const openField = async (field) => {
      await js(`document.querySelector('.stylepill[data-field="${field}"]').click()`);
      await delay(60);
    };

    assert.equal(await js('document.querySelector(".thumb--gen").disabled'), true);
    assert.equal(await js('window.__generated'), 0);
    await openField('medium');
    await js('(()=>{const e=document.querySelector("select[aria-label=统一画风]");e.value="anime";e.dispatchEvent(new Event("change",{bubbles:true}))})()');
    await openField('world');
    await edit('剧情时代与世界观', '架空古代书院，木构院落');
    await openField('avoid');
    await edit('我不希望', '霓虹灯、现代玻璃幕墙、塑料质感');
    await openField('visual');
    await edit('我希望', '二维赛璐璐，青灰与赭石，统一线条与柔和阴影');
    await until('document.body.innerText.includes("未保存 · 关闭即保存")');
    assert.equal(await js('document.querySelector(".thumb--gen").disabled'), true);

    // 关闭胶囊即保存，保存完成后面板才收拢
    await js('document.querySelector(".stylepill[aria-expanded=\\"true\\"]").click()');
    await until('!document.querySelector(".stylepop")');
    await until('document.body.innerText.includes("已保存项目全局风格")');
    await delay(250);
    await shot(options.styleShot);
    console.log('  ok   未确定风格时禁止出图；四胶囊关闭时保存');
    // 点生成就出图：没有预览抽屉，卡片与主图台先转圈，完成才算提交
    await js('window.__deferGenerate=true');
    await click('✦ 生成设定板');
    await until('Boolean(document.querySelector(".assetbusy__ring"))');
    assert.equal(await js('Boolean(document.querySelector(".dialog--asset-preview"))'), false);
    assert.equal(await js('document.querySelector(".assetitem--active .assetitem__meta").textContent.includes("生成中")'), true);
    assert.equal(await js('document.querySelector(".thumb--gen").textContent.includes("生成中")'), true);
    await delay(150);
    await shot(options.busyShot);
    await js('window.__releaseGenerate()');
    await js('window.__deferGenerate=false');
    await until('!document.querySelector(".assetbusy__ring")');
    assert.equal(await js('window.__generated'), 1);
    assert.equal(await js('window.__submission.mode'), 'sheet');
    assert.equal(await js('window.__previewPrompt.includes("cinematic portrait")'), false);
    for (const phrase of ['架空古代书院', '青灰与赭石', '霓虹灯', '青灰色长衫', '同一套服装']) {
      assert.equal(await js(`window.__previewPrompt.includes(${JSON.stringify(phrase)})`), true);
    }
    console.log('  ok   点生成直接出图、生成中显示加载圈、提交内容带项目全局风格');
    await edit('资产描述', '黑发，青灰色长衫，朴素布带，衣袖有磨损。');
    await until('document.body.innerText.includes("有未保存的改动")');
    assert.equal(await js('document.querySelector(".thumb--gen").disabled'), true);
    await click('保存');
    await until('!document.querySelector(".thumb--gen").disabled');
    await click('✦ 生成设定板');
    await until('window.__generated===2 && !document.querySelector(".assetbusy__ring")');
    assert.equal(await js('window.__previewPrompt.includes("衣袖有磨损")'), true);
    console.log('  ok   保存后的文字直接进入下一次生成');
    await js('[...document.querySelectorAll(".assetimage__mode button")][1].click()');
    await click('✦ 生成单人像');
    await until('window.__generated===3 && !document.querySelector(".assetbusy__ring")');
    assert.equal(await js('window.__submission.mode'), 'portrait');
    await js('window.__expire=true');
    await click('✦ 生成单人像');
    await until('document.body.innerText.includes("请重新预览后生成")');
    assert.equal(await js('window.__generated'), 3);
    assert.equal(await js('Boolean(document.querySelector(".assetbusy__ring"))'), false);
    console.log('  ok   模式切换进入提交参数；过期请求报错并收起加载圈');
    const previousPrompt = await js('document.querySelector("[aria-label=生图提示词]").value');
    await js('document.querySelector("[aria-label=允许提出美术补全建议]").click()');
    await click('✦ 展开视觉细节');
    await until('Boolean(document.querySelector(".dialog--asset-prompt"))');
    assert.equal(await js('window.__allowDesign'), true);
    assert.equal(await js('document.querySelector("[aria-label=生图提示词]").value'), previousPrompt);
    assert.equal(await js('document.querySelector("[aria-label=待应用资产提示词]").value.includes("较长的脸部轮廓")'), false);
    await js('document.querySelector("[aria-label=采用美术建议-design_1]").click()');
    await edit('美术建议-head', '较长的脸部轮廓，平缓眉峰与偏窄下颌形成稳定辨识点。');
    await until('document.querySelector("[aria-label=待应用资产提示词]").value.includes("稳定辨识点")');
    assert.equal(await js('document.querySelector("[aria-label=待应用资产提示词]").value.includes("细密织纹")'), false);
    assert.equal(await js('document.querySelector("[aria-label=待应用资产提示词]").value.includes("非原文事实")'), true);
    await js('document.querySelector(".assetprompt__sources").open=true');
    await js('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
    await delay(150);
    await shot(options.richShot);
    await click('应用到编辑框');
    assert.equal(await js('document.querySelector(".thumb--gen").disabled'), true);
    assert.equal(await js('window.__generated'), 3);
    await click('保存');
    await until('!document.querySelector(".thumb--gen").disabled');
    assert.equal(await js('window.__savedPromptFingerprint'), 'source_fingerprint');
    assert.equal(await js('document.querySelector("[aria-label=生图提示词]").value.includes("稳定辨识点")'), true);
    console.log('  ok   原文与同类对照可查看；美术建议默认不采用、可编辑且逐项选择；保存前不出图');
    await js('document.querySelector("[aria-label=允许提出美术补全建议]").click()');
    await click('✦ 展开视觉细节');
    await until('Boolean(document.querySelector(".dialog--asset-prompt"))');
    assert.equal(await js('window.__allowDesign'), false);
    assert.equal(await js('Boolean(document.querySelector(".assetprompt__designs"))'), false);
    await click('应用到编辑框');
    await js('window.__staleDraft=true');
    await click('保存');
    await until('document.body.innerText.includes("请重新展开提示词后再保存")');
    await js('window.__staleDraft=false');
    await click('撤销提示词修改');
    await js('window.__deferPrompt=true');
    await click('✦ 展开视觉细节');
    await until('typeof window.__finishPrompt==="function"');
    await edit('资产描述', '等待生成时修改的描述，应保留这段本地编辑。');
    await js('window.__finishPrompt()');
    await until('document.body.innerText.includes("已保留当前编辑")');
    assert.equal(await js('Boolean(document.querySelector(".dialog--asset-prompt"))'), false);
    assert.equal(await js('document.querySelector("[aria-label=资产描述]").value.includes("应保留")'), true);
    console.log('  ok   保守模式不补设计；过期保存报错可撤销；迟到结果不覆盖本地编辑');
    await delay(120);
    await click('再次提取');
    await until('Boolean(document.querySelector(".dialog--extraction"))');
    assert.equal(await js('document.querySelectorAll(".extractrow input:checked").length'), 0);
    await js('document.querySelector(".extractrow input").click()');
    await click('覆盖并写入');
    await until('document.body.innerText.includes("提取完成")');
    assert.deepEqual(await js('window.__cover.keep'), ['hero']);
    assert.equal(await js('Boolean(document.querySelector(".dialog--extraction"))'), false);
    console.log('  ok   再次提取默认不保留，勾选后可保留并覆盖其余资产');
    await delay(150);
    await click('再次提取');
    await until('Boolean(document.querySelector(".dialog--extraction"))');
    await click('覆盖并写入');
    await until('!document.querySelector(".dialog--extraction")');
    assert.deepEqual(await js('window.__cover.keep'), []);
    console.log('  ok   不勾选任何资产时以空保留名单提交覆盖');

    // 七张图时第五格为「更多」，浮窗点图只换主图，不收起浮窗
    assert.equal(await js('document.querySelectorAll(".assetrail__strip .assetrail__thumb").length'), 4);
    assert.equal(await js('Boolean(document.querySelector(".assetmore__thumb"))'), true);
    await js('document.querySelector(".assetmore__thumb").click()');
    await until('Boolean(document.querySelector(".assetmorepop"))');
    assert.equal(await js('document.querySelectorAll(".assetmorepop__item").length'), 3);
    await delay(250);
    await shot(options.moreShot);
    const pickedSrc = await js('(() => { const item = document.querySelector(".assetmorepop__item"); const src = item.querySelector("img").getAttribute("src"); item.click(); return src; })()');
    await delay(150);
    assert.equal(await js('document.querySelector(".assetstage__img")?.getAttribute("src")'), pickedSrc);
    assert.equal(await js('Boolean(document.querySelector(".assetmorepop"))'), true);
    await js('document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }))');
    await until('!document.querySelector(".assetmorepop")');
    console.log('  ok   五张以上折叠为更多，浮窗点图预览且保持展开');

    // 右键非主图 = 设为主图：这张图排到第一，封面跟着换
    const secondSrc = await js('(() => { const el = document.querySelectorAll(".assetrail__strip .assetrail__thumb")[1]; return el ? el.querySelector("img").getAttribute("src") : ""; })()');
    await js('(() => { const el = document.querySelectorAll(".assetrail__strip .assetrail__thumb")[1]; el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); })()');
    await until('window.__primary === "legacy_1"');
    await until('document.querySelector(".assetrail__strip .assetrail__thumb img").getAttribute("src") === ' + JSON.stringify(secondSrc));
    assert.equal(await js('Boolean(document.querySelector(".assetrail__strip .assetrail__thumb .assetrail__primary"))'), true);
    assert.equal(await js('document.body.innerText.includes("已设为主图")'), true);
    console.log('  ok   右键非主图图片：排到第一并成为主图');
    win.destroy(); app.exit(0);
  } catch (error) { console.error(error); win.destroy(); app.exit(1); }
}
try {
  const out = file('ui');
  await build({ configFile: false, define: { 'process.env.NODE_ENV': '"production"' }, plugins: [react()], logLevel: 'warn', build: { outDir: out, emptyOutDir: false, lib: { entry: file('entry.tsx'), name: 'AssetStyleQa', formats: ['iife'], fileName: () => 'qa.js', cssFileName: 'qa' } } });
  writeFileSync(path.join(out, 'index.html'), `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'self';script-src 'self';style-src 'self' 'unsafe-inline';img-src 'self' data:;connect-src 'none'"><link rel="stylesheet" href="qa.css"><div id="root"></div><script src="qa.js"></script>`);
  writeFileSync(file('main.cjs'), '(' + runQa.toString() + ')(' + JSON.stringify({ profile: file('profile'), html: path.join(out, 'index.html'), collapsedShot: path.join(tmpRoot, 'qa-asset-style-collapsed.png'), styleShot: path.join(tmpRoot, 'qa-asset-global-style.png'), busyShot: path.join(tmpRoot, 'qa-asset-generating.png'), richShot: path.join(tmpRoot, 'qa-asset-rich-prompt.png'), moreShot: path.join(tmpRoot, 'qa-asset-more.png') }) + ');');
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(electron, [file('main.cjs')], { env, stdio: 'inherit', windowsHide: true });
  const timer = setTimeout(() => child.kill(), 45000);
  const code = await new Promise((resolve, reject) => { child.on('error', reject); child.on('exit', resolve); }); clearTimeout(timer);
  if (code !== 0) throw Error('资产风格界面验证失败：' + code);
} finally {
  if (path.dirname(scratch) === tmpRoot && path.basename(scratch).startsWith('asset-style-ui-')) rmSync(scratch, { recursive: true, force: true });
}
