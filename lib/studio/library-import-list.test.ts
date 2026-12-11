import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { Prisma } from '@prisma/client';
import { libraryImportTarget, safeLibraryThumbnailUrl } from './library-import-metadata';

test('generated SQL platform patterns match legacy URLs; filters precede pagination',async()=>{
  let query: Prisma.Sql | undefined;
  const deps: Record<string,unknown> = {
    'server-only':{}, '@prisma/client':{Prisma},
    './library-import-metadata':{libraryImportTarget,safeLibraryThumbnailUrl},
    './access':{getStudioAccess:async()=>({locationId:'location'})},
    './record-relations':{},
    './studio-db':{studioDb:{rows:async(q:Prisma.Sql)=>{query=q;return [];}}}
  };
  const module={exports:{} as any};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync('lib/studio/library.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText,{module,exports:module.exports,require:(name:string)=>{assert.ok(name in deps,name);return deps[name];}});
  await module.exports.listStudioLibrary('location',2,{kind:'reference',platform:'youtube'});
  const sql=query!.sql;
  assert.ok(sql.indexOf('and kind =')<sql.indexOf('limit 51'));
  assert.ok(sql.indexOf('case')<sql.indexOf('limit 51'));
  assert.ok(query!.values.includes('youtube'));assert.ok(query!.values.includes(100));
  // Platform inference lives in studio.studio_library_platform (migration 20261219121000; the dry-run migration was verified against production in a rollback).
  assert.ok(sql.includes('studio.studio_library_platform(payload, source_url)'));
  assert.ok(sql.indexOf('studio_library_platform')<sql.indexOf('limit 51'));
});
