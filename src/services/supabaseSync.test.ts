import 'fake-indexeddb/auto';
import {it,expect,vi} from 'vitest';
import {db} from "../db/database";
import {mergeRemote,openCloud,closeCloud,queueComparison} from './supabaseSync';
it('coalesces edits, retries offline and preserves changes on conflict',async()=>{
  const cache=new Map<string,string>();
  vi.stubGlobal('localStorage',{getItem:(k:string)=>cache.get(k)??null,setItem:(k:string,v:string)=>cache.set(k,v),removeItem:(k:string)=>cache.delete(k)});
  vi.stubGlobal('navigator',{locks:{request:vi.fn((_a,_b,fn)=>fn(true))}});
  vi.stubGlobal('window',{addEventListener:vi.fn(),removeEventListener:vi.fn()});
  const el={style:{},setAttribute:vi.fn(),remove:vi.fn()};
  vi.stubGlobal('document',{createElement:()=>el,getElementById:()=>el,body:{append:vi.fn()}});
  const snapshot=Object.fromEntries('products allowanceImports movementImports movementItems countSessions countSessionItems countTransactions damagedCounts movementDrafts'.split(' ').map(k=>[k,[]]));
  let writes=0;
  const request=vi.fn(async(url:string,options:RequestInit)=>{
    if(url.includes('/auth/'))return Response.json({user:{id:'dde14e3b-81ea-4b45-9ed7-c80ac3a490a5',app_metadata:{stock_role:'migration_admin'}},access_token:'test',expires_in:3600});
    if(url.includes('stock_live'))return Response.json([{revision:'a',snapshot}]);
    writes++;
    if(writes===1)throw Error('offline');
    return Response.json(writes===2?JSON.parse(String(options.body)).mutation:null);
  });
  vi.stubGlobal('fetch',request);
  try{
    await openCloud('test','test');
    closeCloud();
    request.mockClear();
    await openCloud('test','test');
    expect(request).toHaveBeenCalledTimes(2);
    expect(request.mock.calls[1][0]).toContain('select=revision');
    vi.useFakeTimers();
    queueComparison();queueComparison();
    await vi.advanceTimersByTimeAsync(710);
    expect(writes).toBe(1);
    expect(cache.has('stock-pilot-unsaved')).toBe(true);
    await vi.advanceTimersByTimeAsync(2100);
    expect(writes).toBe(2);
    expect(cache.has('stock-pilot-unsaved')).toBe(false);
    queueComparison();
    await vi.advanceTimersByTimeAsync(5000);
    expect(writes).toBe(3);
    expect(cache.has('stock-pilot-unsaved')).toBe(true);
  }finally{closeCloud();vi.useRealTimers();vi.unstubAllGlobals()}
});
it('keeps a local addition and imports an independent remote addition',()=>{
  expect(mergeRemote({}, {1:{id:1}}, {2:{id:2}},'countTransactions')).toEqual({2:{id:2}});
});
it('blocks concurrent edits to the same record',()=>{
  expect(()=>mergeRemote({x:1},{x:2},{x:3},'products')).toThrow();
});
it('refreshes a visible desktop on focus without another login',async()=>{
  const cache=new Map<string,string>();
  vi.stubGlobal('localStorage',{getItem:(k:string)=>cache.get(k)??null,setItem:(k:string,v:string)=>cache.set(k,v),removeItem:(k:string)=>cache.delete(k)});
  const lock=vi.fn((_a,_b,fn)=>fn(true));
  vi.stubGlobal('navigator',{locks:{request:lock}});
  const win=new EventTarget();
  vi.stubGlobal('window',win);
  const el={style:{},setAttribute:vi.fn(),remove:vi.fn()};
  vi.stubGlobal('document',{createElement:()=>el,getElementById:()=>el,body:{append:vi.fn()}});
  let revision='first';
  vi.stubGlobal('fetch',vi.fn(async(url:string)=>{
    if(url.includes('/auth/'))return Response.json({user:{id:'dde14e3b-81ea-4b45-9ed7-c80ac3a490a5',app_metadata:{stock_role:'migration_admin'}},access_token:'test',expires_in:3600});
    if(url.includes('stock_live'))return Response.json([{revision,split_ready:true}]);
    if(url.includes('stock_access'))return Response.json({revision,role:'ADMIN',branches:['*']});
    return Response.json({revision,data:revision==='first'?{}:{countTransactions:{123:{id:123,sessionId:7,quantity:15}}}});
  }));
  try{
    await openCloud('a','b');
    expect(await db.countTransactions.get(123)).toBeUndefined();
    revision='second';
    win.dispatchEvent(new Event('focus'));
    await vi.waitFor(async()=>expect((await db.countTransactions.get(123))?.quantity).toBe(15));
    expect(lock).toHaveBeenCalledTimes(2);
  }finally{closeCloud();vi.unstubAllGlobals()}
});
