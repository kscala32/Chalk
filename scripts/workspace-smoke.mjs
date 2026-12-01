import { _electron as electron } from '@playwright/test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
const root = process.cwd();
const directory = await fs.mkdtemp(path.join(os.tmpdir(),'visual-m12-'));
const data = path.join(directory,'app-data');
const executable = path.join(root,'out/Visual Workspace-darwin-arm64/Visual Workspace.app/Contents/MacOS/Visual Workspace');
const env = {...process.env,PATH:'/usr/bin:/bin',VISUAL_WORKSPACE_TEST:'1',VISUAL_WORKSPACE_DATA:data};
delete env.ELECTRON_RUN_AS_NODE;
let app, page;
const report={checks:[],errors:[],directory,network:[]};
const check=name=>{report.checks.push(name);console.log('PASS',name);};
const delay=()=>page.waitForTimeout(250);
async function launch(args=[]) {
 app=await electron.launch({executablePath:executable,args,cwd:directory,env}); page=await app.firstWindow();
 page.on('pageerror',error=>{report.errors.push(error.message);console.log('PAGE ERROR',error.message);});
 page.on('request',request=>{if(/^https?:/.test(request.url()))report.network.push(request.url());});
 await page.waitForFunction(()=>!!window.spike?.getDocument && window.spike.isReady(),{timeout:60000});
 await page.context().setOffline(true);
 await delay();
}
const doc=()=>page.evaluate(()=>window.spike.getDocument());
const scene=()=>page.evaluate(()=>window.spike.getScene());
const preview=proposal=>page.evaluate(value=>window.spike.previewProposal(value),proposal);
const proposalFor=(snapshot,operations,id=crypto.randomUUID())=>({schemaVersion:1,id,boardId:snapshot.boardId,snapshotId:snapshot.id,baseRevision:snapshot.baseRevision,operations});
async function snapshot(ids) {
 const result=await page.evaluate(ids=>window.spike.createSnapshot(ids),ids);
 return result;
}
async function kill() { app.process().kill('SIGKILL');await new Promise(resolve=>app.process().once('exit',resolve));app=null; }
try {
 await launch();
 await page.evaluate(()=>window.spike.newBoard('blank'));
 assert.equal((await doc()).elements.length,0);
 await page.evaluate(()=>window.spike.newBoard('brainstorm'));
 assert((await scene()).some(e=>e.customData?.kind==='note'));
 await page.evaluate(()=>window.spike.newBoard('process'));
 assert((await scene()).some(e=>e.id==='duplicates'));
 check('Blank, Brainstorm and Process Flow starters create independent editable boards');
 const original=path.join(directory,'process.visualboard'), copy=path.join(directory,'copy.visualboard');
 await page.evaluate(file=>window.spike.save(file),original);
 const first=await doc();
 await page.evaluate(file=>window.spike.saveAs(file),copy);
 assert.notEqual((await doc()).boardId,first.boardId);
 assert.equal(JSON.parse(await fs.readFile(original,'utf8')).boardId,first.boardId);
 await page.evaluate(file=>window.spike.open(file),original);
 assert.equal((await doc()).boardId,first.boardId);
 check('Save As creates an independent identity and preserves the original board');
 await page.locator('header input').fill('Edited process');await delay();
 await app.evaluate(()=>{process.env.VISUAL_WORKSPACE_DIRTY='cancel';});
 await page.evaluate(file=>window.spike.open(file),copy);
 assert.equal((await doc()).boardId,first.boardId);assert.equal((await doc()).title,'Edited process');
 await app.evaluate(()=>{process.env.VISUAL_WORKSPACE_DIRTY='discard';});
 check('Dirty Cancel preserves the current board and unsaved title');
 await app.evaluate(({app},file)=>app.emit('open-file',{preventDefault(){}},file),original);await delay();
 assert.equal((await doc()).boardId,first.boardId);
 assert.equal(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().length),1);
 await app.evaluate(()=>{process.env.VISUAL_WORKSPACE_DIRTY='cancel';});
 await page.locator('header input').fill('Finder pending edit');
 await app.evaluate(({app},file)=>app.emit('open-file',{preventDefault(){}},file),copy);await delay();
 assert.equal((await doc()).boardId,first.boardId);assert.equal((await doc()).title,'Finder pending edit');
 await app.evaluate(()=>{process.env.VISUAL_WORKSPACE_DIRTY='discard';});
 await page.locator('header input').fill('Edited process');await delay();
 check('Finder open events focus duplicate files and preserve the latest edits when cancelled');

 const bytes=await fs.readFile(original,'utf8');await fs.writeFile(original,bytes+'\n');
 await assert.rejects(page.evaluate(file=>window.spike.save(file),original));
 assert.equal(await fs.readFile(original,'utf8'),bytes+'\n');assert.equal((await doc()).title,'Edited process');
 const preserved=path.join(directory,'preserved.visualboard');
 await page.evaluate(file=>window.spike.saveAs(file),preserved);
 check('External edits remain untouched and Save As preserves dirty edits');
 const saved=await doc();
 const grant=await snapshot(['bulk-frame']);
 const operations=[
  {type:'add',ref:'duplicate-note',kind:'note',text:'Resolve duplicates',x:800,y:560,width:220,height:100,color:'#ffdacf'},
  {type:'connect',ref:'duplicate-edge',from:'duplicates',to:'duplicate-note',label:'Duplicates found'},
  {type:'move',id:'duplicates',x:800,y:210}
 ];
 const proposal=proposalFor(grant,operations);
 const before=await doc();
 await preview(proposal);await delay();
 await page.getByRole('button',{name:'Expand preview',exact:true}).click();
 assert(await page.getByRole('dialog',{name:'Proposal changes'}).isVisible());
 await page.getByRole('button',{name:'Close preview',exact:true}).click();
 assert(!await page.getByRole('dialog',{name:'Proposal changes'}).isVisible());
 assert.equal((await doc()).revision,before.revision);assert.deepEqual((await doc()).elements,before.elements);
 await page.evaluate(()=>window.spike.dismissProposal());
 assert.equal((await doc()).revision,before.revision);assert.deepEqual((await doc()).elements,before.elements);
 check('Read-only preview and Dismiss leave live scene and revision unchanged');
 await preview(proposal);
 const recoveryRoot=path.join(data,'recovery'), backup=path.join(data,'recovery-backup');
 await fs.rename(recoveryRoot,backup);await fs.writeFile(recoveryRoot,'checkpoint obstruction');
 try {
  await assert.rejects(page.evaluate(()=>window.spike.applyProposal()));
  assert.deepEqual((await doc()).elements,before.elements);assert.equal((await doc()).revision,before.revision);
  assert.equal((await page.evaluate(()=>window.spike.getPending())).proposal.id,proposal.id);
  await page.locator('.canvas .excalidraw').focus();await page.keyboard.press('Meta+z');await delay();
  assert.deepEqual((await doc()).elements,before.elements);
 } finally {await fs.unlink(recoveryRoot);await fs.rename(backup,recoveryRoot);}
 check('Failed checkpoint leaves the scene, revision, undo history and pending proposal intact');
 await page.evaluate(()=>window.spike.applyProposal());await delay();
 const applied=await doc();
 assert(applied.receipts.includes(proposal.id));assert.notEqual(applied.revision,before.revision);
 assert(applied.elements.some(e=>e.type==='text'&&(e.originalText||e.text)==='Resolve duplicates'));
 assert.equal(applied.elements.find(e=>e.id==='duplicates').y,210);
 for(const id of ['sku','range','preview','confirm','result'])assert.deepEqual(applied.elements.find(e=>e.id===id),before.elements.find(e=>e.id===id));
 check('Validated add/connect/move applies once with a durable receipt and preserved unselected nodes');
 await page.locator('.canvas .excalidraw').focus();await page.keyboard.press('Meta+z');await delay();
 const undone=await doc();await fs.writeFile(path.join(root,'agents/runs/m12-undo-debug.json'),JSON.stringify({before,applied,undone,active:await page.evaluate(()=>({tag:document.activeElement?.tagName,cls:document.activeElement?.className,canvasClass:document.querySelector('.canvas .excalidraw')?.className,undoDisabled:document.querySelector('.canvas [data-testid="button-undo"]')?.disabled,redoDisabled:document.querySelector('.canvas [data-testid="button-redo"]')?.disabled}))},null,2));assert.equal(undone.elements.length,before.elements.length);assert.equal(undone.elements.find(e=>e.id==='duplicates').y,before.elements.find(e=>e.id==='duplicates').y);assert.notEqual(undone.revision,applied.revision);
 await page.keyboard.press('Meta+Shift+z');await delay();assert.equal((await doc()).elements.length,applied.elements.length);
 check('Accepted proposal undoes and redoes as one step with a fresh revision');
 await assert.rejects(preview(proposal));
 const grant2=await snapshot(['sku']);
 await assert.rejects(preview(proposalFor(grant2,[{type:'move',id:'sku',x:150,y:150}])));
 await assert.rejects(preview(proposalFor(grant2,[{type:'rename',id:'result',text:'unshared'}])));
 await assert.rejects(preview(proposalFor(grant2,[{type:'add',ref:'bad',kind:'note',x:0,y:0,width:-1,height:100}])));
 await page.evaluate(id=>window.desktop.revokeSnapshot(id),grant2.id);
 await assert.rejects(preview(proposalFor(grant2,[{type:'add',ref:'note',kind:'note',x:0,y:0,width:100,height:100}])));
 check('Stale, duplicate, invalid geometry, unshared changes, crossing connectors and revoked shares are rejected');
 const share=await snapshot(['sku']);
 const snapshotFile=path.join(directory,'selection.snapshot.json');
 await page.evaluate(({share,file})=>window.desktop.exportSnapshot(share,file),{share,file:snapshotFile});
 assert.deepEqual(JSON.parse(await fs.readFile(snapshotFile,'utf8')).scopeIds,share.scopeIds);
 const imported=proposalFor(share,[{type:'add',ref:'imported',kind:'note',text:'Imported question',x:380,y:350,width:220,height:100}]);
 const proposalFile=path.join(directory,'proposal.json');await fs.writeFile(proposalFile,JSON.stringify(imported));
 const parsed=await page.evaluate(file=>window.desktop.importProposal(file),proposalFile);assert.equal(parsed.id,imported.id);
 await preview(parsed);await page.evaluate(()=>window.spike.applyProposal());await delay();
 check('Exported scoped snapshot and imported JSON proposal share the same approval path');
 const fullGrant=await snapshot(['bulk-frame']);
 const variants=proposalFor(fullGrant,[
  {type:'rename',id:'sku',text:'Choose package'},
  {type:'rename',id:'flow-0',text:'Select range'},
  {type:'add',ref:'questions',kind:'frame',text:'Open Questions',x:1100,y:600,width:600,height:250},
  {type:'add',ref:'question-1',kind:'note',text:'Retry?',x:1140,y:650,width:220,height:120,frameRef:'questions'},
  {type:'add',ref:'question-2',kind:'note',text:'Partial write?',x:1400,y:650,width:220,height:120,frameRef:'questions'},
  {type:'add',ref:'caption',kind:'text',text:'Review notes',x:1000,y:500,width:200,height:40},
  {type:'add',ref:'ellipse',kind:'ellipse',text:'Result',x:100,y:650,width:180,height:100},
  {type:'add',ref:'diamond',kind:'diamond',text:'Retry',x:350,y:650,width:180,height:160},
  {type:'add',ref:'rectangle',kind:'rectangle',text:'Review',x:600,y:650,width:180,height:100},
  {type:'connect',ref:'same-frame-edge',from:'sku',to:'range',label:'Selected'}
 ]);
 await preview(variants);await page.evaluate(()=>window.spike.applyProposal());await delay();
 const variantDoc=await doc();assert(variantDoc.receipts.includes(variants.id));
 assert(variantDoc.elements.some(e=>e.type==='frame'&&e.name==='Open Questions'));
 assert(variantDoc.elements.some(e=>e.originalText==='Choose package'));
 assert(variantDoc.elements.some(e=>e.type==='ellipse'));assert(variantDoc.elements.some(e=>e.originalText==='Review notes'));
 check('All proposal shape kinds, sections, forward frame references, renames and same-frame connectors apply through the real SDK');

 const continuousStart=Date.now();
 let continuousCheckpoint=false;
 for(let index=0;index<102;index++) {
  await page.locator('header input').fill(`Continuous ${index}`);
  await page.waitForTimeout(95);
  if(index===95) {
   const state=await page.evaluate(()=>window.desktop.ready());
   const checkpoint=state.recoveries.find(r=>r.document.title.startsWith('Continuous')&&Date.parse(r.updatedAt)>=continuousStart);
   continuousCheckpoint=!!checkpoint;
   if(checkpoint){report.continuousCheckpointMs=Date.parse(checkpoint.updatedAt)-continuousStart;assert(report.continuousCheckpointMs<=10000);}
  }
 }
 assert(continuousCheckpoint);
 check('Continuous editing produces a recovery checkpoint within ten seconds');
 const quietStart=Date.now();
 await page.locator('header input').fill('回復 test — unnamed and named recovery');await delay();
 await page.waitForTimeout(2200);
 const ready=await page.evaluate(()=>window.desktop.ready());const quietCheckpoint=ready.recoveries.find(r=>r.document.title.includes('回復'));assert(quietCheckpoint);
 report.quietCheckpointMs=Date.parse(quietCheckpoint.updatedAt)-quietStart;assert(report.quietCheckpointMs<=2000);
 const recoverable=await doc();
 await kill();await launch();
 const restarted=await page.evaluate(()=>window.desktop.ready());
 const recovery=restarted.recoveries.find(r=>r.document.boardId===recoverable.boardId);assert(recovery);
 await page.evaluate(id=>window.spike.recover(id),recovery.id);
 const recovered={document:await doc()};
 // Open a saved recovery copy through the normal renderer document path.
 const recoveryFile=path.join(directory,'recovered.visualboard');await fs.writeFile(recoveryFile,JSON.stringify(recovered.document));
 await page.evaluate(file=>window.spike.open(file),recoveryFile);await delay();
 assert.equal((await doc()).title,recoverable.title);assert((await doc()).receipts.includes(imported.id));
 await assert.rejects(page.evaluate(file=>window.desktop.importProposal(file),proposalFile));
 check('Crash restart recovers composed text, edited scene and durable proposal deduplication');
 const current=await doc();const published=await snapshot(['sku']);
 const delayed=proposalFor(published,[{type:'add',ref:'delayed',kind:'note',text:'After restart',x:600,y:350,width:200,height:100}]);
 const delayedFile=path.join(directory,'delayed.json');await fs.writeFile(delayedFile,JSON.stringify(delayed));
 await page.evaluate(file=>window.spike.save(file),recoveryFile);
 await app.close();app=null;await launch([recoveryFile]);
 await page.waitForFunction(id=>window.spike.getDocument().boardId===id,current.boardId);
 const delayedParsed=await page.evaluate(file=>window.desktop.importProposal(file),delayedFile);
 await preview(delayedParsed);await page.evaluate(()=>window.spike.dismissProposal());
 check('Cold file launch and persisted selection grants support delayed imports after restart');
 const latest=await snapshot(['sku']);
 const start=Date.now();
 const generation=page.evaluate(snapshot=>window.desktop.generate(snapshot,'Add exactly one yellow note at x=400, y=350, width=220, height=100, text="When should we retry?". Use type add, kind note, ref retry. No other operations. Copy identifiers exactly from the snapshot. Use a unique proposal id.',[]),latest);
 await page.waitForTimeout(300);await page.evaluate(()=>window.spike.setView(.8,20,30));
 assert.equal((await page.evaluate(()=>window.spike.getAppState())).zoom.value,.8);
 const generated=await generation;report.ollamaDurationMs=Date.now()-start;
 await preview(generated);await page.evaluate(()=>window.spike.applyProposal());await delay();
 assert((await doc()).receipts.includes(generated.id));
 check('Real qwen3:14b loopback generation validates, previews and applies while canvas stays responsive offline');
 const cancelShare=await snapshot(['sku']);
 const pending=page.evaluate(s=>window.desktop.generate(s,'Add a note about retry questions',[]),cancelShare);const cancelled=assert.rejects(pending);
 await page.waitForTimeout(100);await page.evaluate(()=>window.desktop.cancelGeneration());await cancelled;
 check('Local generation cancellation releases the request without editing the board');
 await app.evaluate(()=>{globalThis.__realFetch=globalThis.fetch;globalThis.fetch=async()=>{throw new Error('Ollama stopped');};});
 await assert.rejects(page.evaluate(s=>window.desktop.generate(s,'Add a question',[]),cancelShare));
 await app.evaluate(()=>{globalThis.fetch=globalThis.__realFetch;delete globalThis.__realFetch;});
 await page.evaluate(()=>window.spike.setView(.9,0,0));
 assert.equal((await page.evaluate(()=>window.spike.getAppState())).zoom.value,.9);
 check('Unavailable Ollama reports an error and leaves the editor usable');
 assert.equal(report.network.length,0);assert.equal(report.errors.length,0);
 await page.screenshot({path:path.join(root,'agents/runs/m12-workspace.png')});
 report.passed=true;
} catch(error) { console.error(error);report.passed=false;report.failure=error.stack;process.exitCode=1;if(page)await page.screenshot({path:path.join(root,'agents/runs/m12-failure.png')}).catch(()=>{}); }
finally { if(app) await app.close().catch(()=>app.process().kill('SIGKILL'));await fs.writeFile(path.join(root,'agents/runs/m12-smoke.json'),JSON.stringify(report,null,2)); }
