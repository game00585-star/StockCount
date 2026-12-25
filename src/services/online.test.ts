import 'fake-indexeddb/auto';
import {expect,it,vi} from 'vitest';
import {loadPictures} from './supabaseSync';
import {auditRepository} from './auditRepository';
import {db} from '../db/database';
import {resolveSessionItems} from './sessionItems';
import {backupTableNames,parseBackupText} from './backupService';

it('preserves totals and order when one image fails',async()=>{
 const rows=[{id:1,photoDataUrl:'data:image/webp;base64,YQ==',quantity:2},{id:2,photoDataUrl:'broken',quantity:5}];
 const ok=vi.fn();
 const result=await loadPictures(rows,ok);
 expect(ok).toHaveBeenCalledTimes(2);
 expect(result[0]).toEqual(rows[0]);
 expect(result[1]).toMatchObject({quantity:5,photoDataUrl:''});
 expect(rows[1].photoDataUrl).toBe('broken');
});
it('archives without deleting children and freezes the closed allowance',async()=>{
 await db.delete();await db.open();
 const now=new Date();
 const id=await auditRepository.createSession({branchName:'Test',auditorName:'A',countDate:now,note:''});
 await db.products.add({productCode:'P',productName:'original',unit:'pc',categoryCode:'',categoryName:'',isActive:true,createdAt:now,updatedAt:now});
 await auditRepository.useAllowanceForSession(id,1);
 await auditRepository.closeSession(id);
 const closed=await db.countSessions.get(id);
 expect(closed?.frozen).toBe(true);
 const items=await db.countSessionItems.toArray();
 expect(resolveSessionItems(closed,items,[])[0].productNameSnapshot).toBe('original');
 const second=await auditRepository.createSession({branchName:'Test2',auditorName:'A',countDate:now,note:''});
 await db.table('damagedCounts').add({sessionId:second,photoDataUrl:'data:image/png;base64,YQ=='});
 await auditRepository.deleteSession(second);
 expect((await db.countSessions.get(second))?.status).toBe('TRASH');
 expect(await db.damagedCounts.count()).toBe(1);
});
it('reads older backups and warns on incomplete photos',()=>{
 const data=Object.fromEntries(backupTableNames.filter(t=>t!=='reportPrices').map(t=>[t,[]])) as Record<string,unknown[]>;
 data.countSessions=[{id:1,sessionNumber:'T',branchName:'A'}];data.damagedCounts=[{sessionId:1,photoDataUrl:'storage:missing'}];
 const doc=parseBackupText(JSON.stringify({format:'audit-stock-count-backup',version:2,data,comparisons:{1:'{}'}})).document;
 expect(doc.missingPhotos).toBe(1);
 expect(doc.data.reportPrices).toEqual([]);
 expect(doc.comparisons).toEqual({1:'{}'});
});
