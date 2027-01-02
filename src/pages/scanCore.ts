import type {CountSessionItem,Product} from '../types';

export function scanIndex(products:Pick<Product,'productCode'|'barcode'>[],items:CountSessionItem[],session?:number){
  const links=new Map<string,Set<string>>(), active=new Map<string,CountSessionItem>();
  function add(value:string|undefined,code:string){
    const key=value?.trim();
    if(!key)return;
    if(!links.has(key))links.set(key,new Set());
    links.get(key)!.add(code);
  }
  for(const p of products){
    add(p.productCode,p.productCode);
    add(p.barcode,p.productCode);
  }
  for(const item of items)if(session&&item.sessionId===session){
    active.set(item.productCode,item);
    add(item.productCode,item.productCode);
  }
  return (raw:string,retail=false)=>{
    const key=raw.trim();
    const alt=retail&&valid(key,'UPCA')?'0'+key:retail&&key.startsWith('0')&&valid(key,'EAN13')?key.slice(1):'';
    const codes=alt?new Set([...(links.get(key)||[]),...(links.get(alt)||[])]):links.get(key);
    if(codes&&codes.size>1)return 'รหัสซ้ำหลายสินค้า · โปรดเลือกรายการด้วยตนเอง';
    const item=codes&&active.get([...codes][0]);
    return item||'ไม่พบรหัสนี้ในรอบนับ · ลองสแกนใหม่';
  };
}
export function valid(code:string,format:string){
  if(!code||code!==code.trim()||[...code].some(c=>c.charCodeAt(0)<32))return false;
  const type=format.toUpperCase().replace(/[-_ ]/g,'');
  const len:Record<string,number>={EAN13:13,EAN8:8,UPCA:12,ITF14:14};
  if(!Object.hasOwn(len,type))return ['CODE128','CODE39','CODE39STD','CODE93','ITF','CODABAR'].includes(type);
  return code.length===len[type]&&/^\d+$/.test(code)&&[...code].reverse().reduce((sum,n,i)=>sum+Number(n)*(i%2?3:1),0)%10===0;
}
export type Hit={code:string;format:string};
export function gate(){
  let last='',time=0;
  return (hits:Hit[],now:number)=>{
    const one=hits.length===1?hits[0]:null;
    if(!one||!valid(one.code,one.format)){last='';return ''}
    const retail=/^(EAN[_-]?13|UPC[_-]?A)$/i.test(one.format);
    const id=retail?'EAN:'+one.code.padStart(13,'0'):'raw:'+one.code;
    if(last===id&&now-time<1250){last='';return one.code}
    last=id;time=now;return '';
  };
}
export function improve(frame:ImageData,dark:boolean,binary:boolean){
  const {width:w,height:h,data:d}=frame;
  const gray=new Uint8ClampedArray(w*h);
  for(let i=0;i<gray.length;i++){
    const k=i*4;
    gray[i]=(d[k]*77+d[k+1]*150+d[k+2]*29)>>8;
  }
  for(let y=1;y<h-1;y++){
    let sum=0;
    for(let x=0;x<Math.min(16,w);x++)sum+=gray[y*w+x];
    for(let x=1;x<w-1;x++){
      const i=y*w+x;
      if(x+15<w)sum+=gray[i+15];
      if(x>16)sum-=gray[i-17];
      const smooth=(gray[i-w]+gray[i+w]+6*gray[i])/8;
      const v=smooth+.25*(2*gray[i]-gray[i-1]-gray[i+1]);
      const mean=sum/(Math.min(w,x+16)-Math.max(0,x-16));
      d[4*i]=d[4*i+1]=d[4*i+2]=binary?(v<mean-5?0:255):
        ((dark?Math.sqrt(Math.max(0,v)*255):v)-115)*1.35+115;
    }
  }
  return frame;
}
