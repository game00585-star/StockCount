import {it,expect,vi,afterEach} from 'vitest';
import handler from '../api/stock-users.js';
const owner='dde14e3b-81ea-4b45-9ed7-c80ac3a490a5';
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs()});
async function call(body,actor={id:owner,app_metadata:{stock_role:'migration_admin'}}){
  vi.stubEnv('SUPABASE_SECRET_KEY','sb_secret_test');
  const fetch=vi.fn(async path=>Response.json(path.endsWith('/user')?actor:{users:[]}));
  vi.stubGlobal('fetch',fetch);
  const res={statusCode:200,setHeader(){},status(code){this.statusCode=code;return this},json(data){this.data=data}};
  await handler({method:'POST',headers:{authorization:'Bearer test','content-type':'application/json'},body},res);
  return {res,fetch};
}
it('rejects staff and disabled admins before any privileged request',async()=>{
  for(const role of ['USER','AUDITOR','ADMIN']){
    const {res,fetch}=await call({action:'list'},{id:'staff',app_metadata:{stock_owner:owner,stock_active:role!=='ADMIN',stock_role:role}});
    expect(res.statusCode).toBe(403);expect(fetch).toHaveBeenCalledTimes(1);
  }
});
it('protects the owner',async()=>expect((await call({action:'toggle',id:owner,enabled:false})).res.statusCode).toBe(403));
it('requires branch assignments and rejects wildcard access',async()=>{
  for(const branches of [[],['*']])expect((await call({action:'create',email:'a@example.com',displayName:'A',password:'test-only-long',branches,role:'USER'})).res.statusCode).toBe(400);
});
it('creates scoped membership without returning a password',async()=>{
  const {res,fetch}=await call({action:'create',email:'a@example.com',displayName:'A',password:'test-only-long',branches:['B'],role:'USER'});
  expect(res.data).toEqual({ok:true});
  expect(JSON.parse(fetch.mock.calls[1][1].body).app_metadata.stock_branches).toEqual(['B']);
});
