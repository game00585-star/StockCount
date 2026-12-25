import {resolveSessionItems} from './sessionItems';
import {db} from '../db/database';
import type {CountSession,CountTransaction,ParsedMovement,ParsedProduct,ProductMasterRow} from '../types';
import {createSessionNumber,enrichAllowanceWithProductMaster} from '../utils/stock';
import {currentId,newRowId,movementStart,queueDeletes, queueSync} from './supabaseSync';
import {getCurrentUser,verifyHistoryDeleteCredentials} from './authService';

async function deleteSessionData(sessionId:number){
  const session=await db.countSessions.get(sessionId);
  if(!session||session.status==='TRASH')return;
  await db.countSessions.update(sessionId,{status:'TRASH',priorStatus:session.status,archivedAt:new Date(),archivedBy:currentId(),updatedAt:new Date()});
  queueSync(['countSessions']);
}

export const auditRepository={
  async restoreSession(id:number){
    if(getCurrentUser()?.role!=='ADMIN')throw Error('เฉพาะผู้ดูแล');
    const s=await db.countSessions.get(id);
    if(s?.status!=='TRASH'||!s.priorStatus)throw Error('ไม่พบรอบในถังขยะ');
    await db.countSessions.update(id,{status:s.priorStatus,archivedAt:undefined,archivedBy:undefined,priorStatus:undefined,updatedAt:new Date()});
    queueSync(['countSessions']);
  },
  async applyProductMaster(masterRows:ProductMasterRow[]){
    const products=await db.products.toArray(),now=new Date(),source:ParsedProduct[]=products.map((product,index)=>({row:index+2,productCode:product.productCode,productName:product.productName,unit:product.unit,categoryCode:product.categoryCode,categoryName:product.categoryName,barcode:product.barcode,unitPrice:product.unitPrice})),matched=enrichAllowanceWithProductMaster(source,masterRows).filter(row=>row.masterMatched),oldByCode=new Map(products.map(product=>[product.productCode,product]));
    if(matched.length)await db.products.bulkPut(matched.map(row=>({...oldByCode.get(row.productCode)!,barcode:row.barcode,unitPrice:row.unitPrice,updatedAt:now})));
    if(matched.length)queueSync(['products']);
    return matched.length;
  },
  async saveAllowance(fileName:string,rows:ParsedProduct[],by='ผู้ใช้งาน'){
    const now=new Date(),valid=rows.filter(r=>r.status==='insert'||r.status==='update');
    await db.transaction('rw',db.products,db.allowanceImports,async()=>{
      await db.products.bulkPut(valid.map(r=>({productCode:r.productCode,productName:r.productName,unit:r.unit,categoryCode:r.categoryCode,categoryName:r.categoryName,barcode:r.barcode,unitPrice:r.unitPrice,isActive:true,createdAt:now,updatedAt:now})));
      await db.allowanceImports.add({id:newRowId(),fileName,totalRows:rows.length,insertedCount:rows.filter(r=>r.status==='insert').length,updatedCount:rows.filter(r=>r.status==='update').length,skippedCount:rows.filter(r=>r.status==='skip').length,duplicateCount:rows.filter(r=>r.status==='duplicate').length,invalidCount:rows.filter(r=>r.status==='invalid').length,importedAt:now,importedBy:by});
    });
    queueSync(['products','allowanceImports']);
  },
  async clearAllowance(){
    if(getCurrentUser()?.role!=='ADMIN')throw new Error('เฉพาะผู้ดูแลระบบ (Admin) เท่านั้นที่ลบข้อมูล Allowance ได้');
    await db.transaction('rw',db.products,db.allowanceImports,async()=>{
      await db.products.clear();
      await db.allowanceImports.clear();
    });
    await queueDeletes([{table:'products',key:'*'},{table:'allowanceImports',key:'*'}]);
  },
  async deleteAllowanceImport(importId:number){
    if(getCurrentUser()?.role!=='ADMIN')throw new Error('เฉพาะผู้ดูแลระบบ (Admin) เท่านั้นที่ลบประวัติ Import ได้');
    await db.allowanceImports.delete(importId);
    await queueDeletes([{table:'allowanceImports',key:importId}]);
  },
  async createSession(data:Pick<CountSession,'branchName'|'countDate'|'auditorName'|'note'>):Promise<number>{
    const now=new Date(),today=await db.countSessions.filter(s=>new Date(s.createdAt).toDateString()===now.toDateString()).count();
    const rowId=newRowId();
    const id=Number(await db.countSessions.add({...data,id:rowId,sessionNumber:createSessionNumber(now,today+1)+(rowId?'-'+rowId.toString(36):''),status:'ACTIVE',createdBy:data.auditorName,createdAt:now,updatedAt:now}));
    queueSync(['countSessions']);return id;
  },
  async addMovement(fileName:string,rows:ParsedMovement[],session:CountSession,by:string){
    const now=new Date();
    const first=await movementStart();
    const importId=await db.transaction('rw',db.movementImports,db.movementItems,db.countSessionItems,db.countSessions,async()=>{
      const current=await db.countSessions.get(session.id!);
      if(current?.status!=='ACTIVE')throw Error('รอบนี้ไม่เปิดรับรายการ');
      const selected=new Set(rows.filter(r=>r.selected&&r.matched&&r.product).map(r=>r.productCode));
      const previous=await db.countSessionItems.where('sessionId').equals(session.id!).toArray();
      const stale=previous.filter(r=>!selected.has(r.productCode));
      if(stale.length){
        const counted=await db.countTransactions.where('sessionId').equals(session.id!).toArray();
        if(counted.length)throw Error('มีการนับแล้ว กรุณาสร้างรอบใหม่ก่อนเปลี่ยนชุดสินค้า');
        await db.countSessionItems.bulkDelete(stale.map(r=>r.id!));
      }
      const importId=Number(await db.movementImports.add({id:newRowId(),fileName,branchName:session.branchName,totalRows:rows.length,matchedCount:rows.filter(r=>r.matched).length,unmatchedCount:rows.filter(r=>!r.matched&&r.status==='valid').length,duplicateCount:rows.filter(r=>r.status==='duplicate').length,invalidCount:rows.filter(r=>r.status==='invalid').length,importedAt:now,importedBy:by}));
      await db.movementItems.bulkAdd(rows.map((r,index)=>({...first?{id:first+index}:{},movementImportId:importId,productCode:r.productCode,sourceProductName:r.sourceProductName,sourceUnit:r.sourceUnit,sourceBalance:r.sourceBalance,matched:!!r.matched,matchReason:r.matchReason||'',createdAt:now})));
      for(const r of rows.filter(r=>r.selected&&r.matched&&r.product)){
        const existing=await db.countSessionItems.where('[sessionId+productCode]').equals([session.id!,r.productCode]).first();
        const data={sessionId:session.id!,productCode:r.productCode,productNameSnapshot:r.product!.productName,unitSnapshot:r.product!.unit,sourceBalance:r.sourceBalance,addedAt:existing?.addedAt||now};
        if(existing?.id)await db.countSessionItems.update(existing.id,data);else await db.countSessionItems.add({...data,id:newRowId()});
      }
      await db.countSessions.update(session.id!,{itemSource:'MOVEMENT',movementImportId:importId,movementFileName:fileName,updatedAt:now});
      return importId;
    });queueSync(['movementImports','movementItems','countSessionItems','countSessions']);return importId;
  },
  async useAllowanceForSession(sessionId:number,productCount:number){
    const session=await db.countSessions.get(sessionId);
    if(!session)throw new Error('ไม่พบรอบนับที่ต้องการ');
    const transactionCount=await db.countTransactions.where('sessionId').equals(sessionId).count();
    if(session.status!=='ACTIVE')throw Error('รอบนี้ปิดแล้ว');
    if(session.itemSource==='ALLOWANCE')return;
    if(transactionCount>0)throw Error('เริ่มนับแล้ว กรุณาสร้างรอบใหม่');
    const now=new Date();
    const oldItemKeys=await db.countSessionItems.where('sessionId').equals(sessionId).primaryKeys();
    await db.transaction('rw',db.countSessions,db.countSessionItems,async()=>{
      await db.countSessionItems.where('sessionId').equals(sessionId).delete();
      await db.countSessions.update(sessionId,{itemSource:'ALLOWANCE',allowanceProductCount:productCount,allowanceReferencedAt:now,movementImportId:undefined,movementFileName:undefined,updatedAt:now});
    });
    if(oldItemKeys.length)await queueDeletes(oldItemKeys.map(key=>({table:'countSessionItems',key})));
    queueSync(['countSessions','countSessionItems']);
  },
  async addTransaction(input:Omit<CountTransaction,'id'|'createdAt'>){
    await db.transaction('rw',db.countSessions,db.countTransactions,async()=>{
      if((await db.countSessions.get(input.sessionId))?.status!=='ACTIVE')throw Error('รอบนี้ปิดแล้ว');
      await db.countTransactions.add({...input,id:newRowId(),stockAuthor:currentId(),countedBy:getCurrentUser()?.displayName||input.countedBy,createdAt:new Date()});
    });
    queueSync(['countTransactions']);
  },
  async closeSession(sessionId:number){
    const session=await db.countSessions.get(sessionId);
    if(!session)throw new Error('ไม่พบรอบนับที่ต้องการจบงาน');
    if(session.status==='CLOSED')return;
    if(session.status!=='ACTIVE')throw Error('รอบนี้ไม่ได้เปิดอยู่');
    await db.transaction('rw',db.countSessions,db.countSessionItems,db.products,async()=>{
      if(session.itemSource==='ALLOWANCE'){
        const items=resolveSessionItems(session,await db.countSessionItems.where('sessionId').equals(sessionId).toArray(),await db.products.toArray());
        await db.countSessionItems.bulkAdd(items.filter(item=>!item.id).map(item=>({...item,id:newRowId()})));
      }
      await db.countSessions.update(sessionId,{status:'CLOSED',frozen:true,updatedAt:new Date()});
    });
    queueSync(['countSessions','countSessionItems']);
  },
  async clearSession(sessionId:number){
    const itemKeys=await db.countSessionItems.where('sessionId').equals(sessionId).primaryKeys();
    const transactionKeys=await db.countTransactions.where('sessionId').equals(sessionId).primaryKeys();
    await db.transaction('rw',db.countSessionItems,db.countTransactions,async()=>{await db.countSessionItems.where('sessionId').equals(sessionId).delete();await db.countTransactions.where('sessionId').equals(sessionId).delete();});
    await queueDeletes([
      ...itemKeys.map(key=>({table:'countSessionItems',key})),
      ...transactionKeys.map(key=>({table:'countTransactions',key}))
    ]);
    queueSync(['countSessionItems','countTransactions']);
  },
  async deleteSession(sessionId:number){
    const session=await db.countSessions.get(sessionId);
    if(session?.status==='CLOSED')throw new Error('รอบที่จบงานแล้วต้องลบผ่านเมนูประวัติการนับสินค้า');
    await deleteSessionData(sessionId);
  },
  async deleteClosedSession(sessionId:number,username:string,password:string){
    const session=await db.countSessions.get(sessionId);
    if(!session)throw new Error('ไม่พบประวัติการนับที่ต้องการลบ');
    if(session.status!=='CLOSED')throw new Error('ลบได้เฉพาะรอบที่จบงานแล้ว');
    await verifyHistoryDeleteCredentials(username,password,session.branchName);
    await deleteSessionData(sessionId);
  }
};
