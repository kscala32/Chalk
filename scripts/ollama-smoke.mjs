import { _electron as electron } from '@playwright/test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
const directory=await fs.mkdtemp(path.join(os.tmpdir(),'visual-ollama-'));
const env={...process.env,VISUAL_WORKSPACE_TEST:'1',VISUAL_WORKSPACE_DATA:directory,PATH:'/usr/bin:/bin'};delete env.ELECTRON_RUN_AS_NODE;
const app=await electron.launch({executablePath:path.resolve('out/Visual Workspace-darwin-arm64/Visual Workspace.app/Contents/MacOS/Visual Workspace'),env});
try {
 const page=await app.firstWindow();await page.waitForFunction(()=>!!window.desktop?.generate);await page.context().setOffline(true);
 const start=Date.now();
 const result=await page.evaluate(async()=>{
  const board={formatVersion:1,boardId:crypto.randomUUID(),revision:crypto.randomUUID(),title:'Synthetic assistant test',elements:[{id:'node',type:'rectangle',x:0,y:0,width:180,height:100}],files:{},view:{},receipts:[]};
  await window.desktop.newBoard(board);
  const share=await window.desktop.publishSnapshot({schemaVersion:1,id:crypto.randomUUID(),boardId:board.boardId,baseRevision:board.revision,scopeIds:['node'],elements:board.elements,createdAt:new Date().toISOString()});
  return window.desktop.generate(share,'Add exactly one yellow note at x=250, y=200, width=220, height=100, text="When should we retry?". Use type add, kind note, ref retry. No other operations. Copy identifiers exactly from the snapshot. Use a unique proposal id.',[]);
 });
 await fs.writeFile('agents/runs/ollama-smoke.json',JSON.stringify({passed:true,durationMs:Date.now()-start,proposal:result},null,2));console.log('PASS real local qwen generation',Date.now()-start,'ms',JSON.stringify(result));
} catch(error) {console.error(error);await fs.writeFile('agents/runs/ollama-smoke.json',JSON.stringify({passed:false,error:error.stack},null,2));process.exitCode=1;}
finally {await app.close();}
