import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, realpath, rename, writeFile, readFile, chmod, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { workerStorage, approvalPath, privateDirectory, readApproval, writePrivateJson } from './worker-storage';
import { runThreadAction } from './thread-action';
import type { Profile } from './contract';
function privateHome(dir: string) {
 const previous = process.env;
 process.env = { ...previous, HOME: dir, BUILD_CHECKPOINT_DIR: path.join(dir, "custom root") };
 delete process.env.BUILD_DELIVERY_ROOT;
 return () => { process.env = previous; };
}
const profile = { id:'p', enabled:true, account:'default', provider:'codex', model:'test' } as Profile;

test('Merge sends approval to the original conversation and verifies its Git result, without starting a thread', async () => {
 const dir=await mkdtemp(path.join(await realpath(os.tmpdir()),'thread-action-'));
 const restore = privateHome(dir), storage = workerStorage(process.env);
 const cwd=path.join(dir,'repo'), remote=path.join(dir,'remote');
 const git=(at:string,...args:string[])=>execFileSync('git',['-c','user.name=Fixture','-c','user.email=f@localhost',...args],{cwd:at,encoding:'utf8'}).trim();
 try {
  await mkdir(cwd);git(dir,'init','--bare','-q',remote);git(cwd,'init','-q');
  await writeFile(path.join(cwd,'a.txt'),'before\n');git(cwd,'add','.');git(cwd,'commit','-qm','base');
  const base=git(cwd,'rev-parse','HEAD');git(cwd,'remote','add','origin',remote);git(cwd,'push','-q','origin','HEAD:refs/heads/release/studio-go-live');git(cwd,'checkout','-qb','build/original');
  await writeFile(path.join(cwd,'a.txt'),'approved\n');
  const cli=path.join(dir,'t3');
  await writeFile(cli,`#!/usr/bin/env node
const fs=require('node:fs'),cp=require('node:child_process');const cwd=${JSON.stringify(cwd)},dir=${JSON.stringify(dir)},a=process.argv.slice(2);
if(a[1]==='start')throw Error('Must not start another thread');
if(a[1]==='send'){fs.writeFileSync(dir+'/sent.json',JSON.stringify({args:a,text:fs.readFileSync(0,'utf8')}));cp.execFileSync('git',['-c','user.name=F','-c','user.email=f@localhost','commit','-qam','approved'],{cwd});cp.execFileSync('git',['push','-q','origin','HEAD:refs/heads/release/studio-go-live'],{cwd});console.log('{}');}
else console.log(JSON.stringify({thread:{threadId:'mcp:original',model:'test',providerInstanceId:'codex',status:'completed',activeRunId:null,pendingRequestCount:0,latestRunId:fs.existsSync(dir+'/sent.json')?'new':'old',worktreePath:cwd,branch:'build/original'},messages:[{role:'assistant',text:'Merged with context'}]}));
`);await chmod(cli,0o755);
  let dispatched=0;
  const task = { command: cli, checkout: cwd, canonical: cwd, target: 'release/studio-go-live', worktree: cwd,
    threadId: 'mcp:original', branch: 'build/original', title: 'Fixture', base, files: ['a.txt'], profile, approvalRoot: storage.approvalRoot };
  const action = { id: 'owner-approval', kind: 'merge', state: 'queued', at: '' } as const;
  await assert.rejects(runThreadAction({...task,action:{...action,kind:"deploy",revision:base},
    dispatched:async()=>{dispatched++;}}), /Direct deployment is disabled/);
  assert.equal(dispatched,0);
  const result = await runThreadAction({ ...task, action, dispatched: async () => { dispatched++; } });
  assert.equal(result.sha,git(cwd,'rev-parse','HEAD'));assert.equal(dispatched,1);
  const sent=JSON.parse(await readFile(path.join(dir,'sent.json'),'utf8'));
  assert.equal(sent.args[1],'send');assert.equal(sent.args[2],'mcp:original');assert.match(sent.text,/Build action owner-approval/);
  const receipt = approvalPath(storage, 'owner-approval');
  assert.equal(readApproval(receipt).base, base);
  for (const phase of ['prepare', 'finish']) assert.ok(sent.text.includes(`BUILD_CHECKPOINT_DIR='${storage.checkpointBase}' node --import tsx scripts/build-thread-merge.ts ${phase} '${receipt}'`));
  const original = await readFile(receipt, 'utf8');
  const stop = async () => { throw Error('Stop before send'); };
  await runThreadAction({ ...task, action: { ...action, reconcile: true }, dispatched: stop });
  await assert.rejects(runThreadAction({ ...task, action: { ...action, resume: true }, dispatched: stop }), /Stop before send/);
  await assert.rejects(runThreadAction({ ...task, action, dispatched: stop }), /already exists/);
  assert.equal(await readFile(receipt, 'utf8'), original);
  // Simulate a pre-upgrade approval only in the old HOME location. All paths must hold.
  await rm(receipt);
  const legacy = path.join(storage.homeBase, 'actions', action.id + '.json');
  privateDirectory(path.dirname(legacy));
  const { scope, actionId, ...oldFields } = JSON.parse(original);
  const bytes = JSON.stringify(oldFields);
  await writeFile(legacy, bytes, { mode: 0o600 });
  const { threadMerge } = await import('./thread-merge');
  for (const flags of [{}, { resume: true }, { reconcile: true }]) {
    await assert.rejects(runThreadAction({ ...task, action: { ...action, ...flags }, dispatched: stop }), /unscoped/);
  }
  for (const phase of ['prepare', 'finish'] as const) await assert.rejects(threadMerge(legacy, phase), /unscoped/);
  assert.equal(await readFile(legacy, 'utf8'), bytes);
  await assert.rejects(readFile(receipt), /ENOENT/);
  // Simulate explicit offline review against the known fixture. Keep the original in an archive.
  const archive = path.join(dir, 'archive.json');
  await rename(legacy, archive);
  writePrivateJson(receipt, oldFields, 'create');
  await assert.rejects(threadMerge(receipt, 'prepare'), /Unverified approval receipt/);
  writePrivateJson(receipt, { ...oldFields, scope, actionId }, 'replace');
  await runThreadAction({ ...task, action: { ...action, reconcile: true }, dispatched: stop });
  assert.equal(await readFile(archive, 'utf8'), bytes);
  assert.equal(dispatched, 1);
 } finally {restore();await rm(dir,{recursive:true,force:true});}
});

test('the helper invoked inside the conversation verifies reviewed content and conflict scope before pushing', async () => {
 const { threadMerge }=await import('./thread-merge');
 for(const invalid of ['none','task-content','conflict-scope']) {
  const dir=await mkdtemp(path.join(await realpath(os.tmpdir()),'thread-merge-'));
  const restore = privateHome(dir), storage = workerStorage(process.env);
  const cwd=path.join(dir,'task'),canonical=path.join(dir,'canonical'),remote=path.join(dir,'remote');
  const git=(at:string,...args:string[])=>execFileSync('git',args,{cwd:at,encoding:'utf8'}).trim();
  try {
   await mkdir(cwd);git(dir,'init','--bare','-q',remote);git(cwd,'init','-q');git(cwd,'config','user.name','Fixture');git(cwd,'config','user.email','f@localhost');
   await writeFile(path.join(cwd,'a.txt'),'base\n');git(cwd,'add','.');git(cwd,'commit','-qm','base');
   const base=git(cwd,'rev-parse','HEAD');git(cwd,'remote','add','origin',remote);git(cwd,'worktree','add','-qb','release/studio-go-live',canonical,base);git(canonical,'push','-q','origin','release/studio-go-live');git(cwd,'checkout','-qb','build/original');
   await writeFile(path.join(cwd,'a.txt'),'approved\n');const blob=git(cwd,'hash-object','a.txt');
   privateDirectory(storage.approvalRoot);
   const receipt=approvalPath(storage,'test');writePrivateJson(receipt,{scope:storage.scope,actionId:'test',checkout:cwd,canonical,worktree:cwd,branch:'build/original',target:'release/studio-go-live',title:'Fixture',base,files:['a.txt'],blobs:[{file:'a.txt',blob}]},'create');
   if(invalid==='task-content') {
    await writeFile(path.join(cwd,'a.txt'),'not approved\n');await assert.rejects(threadMerge(receipt,'prepare'),/Unreviewed/);
   } else {
    await threadMerge(receipt,'prepare');
    assert.equal(git(cwd,'ls-remote','origin','refs/heads/release/studio-go-live').split(/\s/)[0],base);
    if(invalid==='conflict-scope'){await writeFile(path.join(canonical,'unrelated.txt'),'not approved\n');git(canonical,'add','unrelated.txt');}
    git(canonical,'commit','-qm','Context-aware merge');
    if(invalid==='conflict-scope')await assert.rejects(threadMerge(receipt,'finish'),/files the task didn't/);
    else {const result=await threadMerge(receipt,'finish');assert.equal(result.sha,git(canonical,'rev-parse','HEAD'));}
   }
   if(invalid!=='none')assert.equal(git(cwd,'ls-remote','origin','refs/heads/release/studio-go-live').split(/\s/)[0],base);
  } finally {restore();await rm(dir,{recursive:true,force:true});}
 }
});
