import { test } from 'node:test';
import assert from 'node:assert/strict';
import { managementSections, managementPageVisible } from '../src/contexts/access-management/domain/navigation.ts';
import { fresh, minorPrice } from '../src/contexts/product-catalog/domain/plan.ts';
import { createCatalogClient } from '../src/contexts/product-catalog/application/client.ts';
import { createManagementClient } from '../src/contexts/access-management/application/client.ts';
import { createDeveloperClient } from '../src/contexts/developer-directory/application/client.ts';

test('management navigation has distinct bounded features; sensitive entries are opt-in',()=>{
  const keys=managementSections.flatMap(s=>s.keys);
  assert.equal(new Set(keys).size,keys.length);
  const options={platformAdmin:false,providerStatus:false,mailInbox:false,smsInbox:false};
  for(const key of ['entitlements','providers','mail','sandbox']) assert.equal(managementPageVisible(key,options),false);
  assert.equal(managementPageVisible('roles',options),true);
  assert.equal(managementPageVisible('sandbox',{...options,smsInbox:true}),true);
});
test('catalog draft is independent and exact integer pricing is accepted',()=>{
  const a=fresh(),b=fresh();a.modules[0].name='changed';assert.equal(b.modules[0].name,'');
  assert.equal(minorPrice('0'),0);assert.equal(minorPrice('150000'),150000);
  for(const v of ['-2','1.2','','NaN','1e2','9007199254740992']) assert.equal(minorPrice(v),undefined);
});
test('feature transport contract preserves scoped URLs, revisions and server bearer forwarding',async()=>{
  const calls=[];const port={request:async(...a)=>{calls.push(a);return [];}};
  const catalog=createCatalogClient(port,'synthetic-bearer','org-test','app-test');
  await catalog.list();await catalog.save('version-id',{expectedVersion:2});await catalog.history('version-id');
  assert.equal(calls[0][0],'/api/v1/developer/organizations/org-test/applications/app-test/product-plans');
  assert.equal(calls[1][0],calls[0][0]+'/version-id/revisions');
  assert.equal(calls[1][1].body.expectedVersion,2);assert.equal(calls[1][1].method,'POST');
  assert.equal(calls[2][0],calls[0][0]+'/version-id/history');
  await createManagementClient(port,'synthetic-bearer')('/organizations');
  await createDeveloperClient(port,'synthetic-bearer')('/organizations');
  assert.equal(calls[3][0],'/api/v1/organizations');assert.equal(calls[4][0],'/api/v1/developer/organizations');
  assert.ok(calls.every(c=>c[1].bearer==='synthetic-bearer'));
});

test('extracted domain and application modules do not import presentation or fetch adapters', async()=>{
  const {readFile,readdir}=await import('node:fs/promises');
  const contexts=new URL('../src/contexts/',import.meta.url);
  for(const name of await readdir(contexts)) for(const layer of ['domain','application']) {
    const dir=new URL(`${name}/${layer}/`,contexts);
    for(const file of await readdir(dir)) {
      const source=await readFile(new URL(file,dir),'utf8');
      assert.doesNotMatch(source,/from\s+["'](?:react|lucide-react)|\bfetch\s*\(|from\s+["'][^"']*(?:presentation|infrastructure|shared\/ui)/,`${name}/${layer}/${file}`);
    }
  }
});
