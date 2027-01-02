import {describe,it,expect,beforeAll} from 'vitest';
import * as writer from 'zxing-wasm/writer';
import * as reader from 'zxing-wasm/reader';
import {gate,scanIndex,valid} from './scanCore';
import type {CountSessionItem} from '../types';

describe('scanner',()=>{
  it('isolates sessions and rejects ambiguity',()=>{
    const item={sessionId:1,productCode:'AB'} as CountSessionItem;
    const products=[{barcode:'000123',productCode:'AB'}];
    const lookup=scanIndex(products,[item],1);
    expect(lookup('000123')).toBe(item);
    expect(typeof lookup('123')).toBe('string');
    expect(typeof scanIndex(products,[item],2)('000123')).toBe('string');
    expect(scanIndex([...products,{barcode:'000123',productCode:'CD'}],[item],1)('000123')).toContain('ซ้ำ');
  });
  it('rejects invalid check digit and resets after multiple labels',()=>{
    expect(valid('4006381333932','ean_13')).toBe(false);
    const check=gate(),hit={code:'AB',format:'code_128'};
    expect(check([hit],1)).toBe('');
    expect(check([hit,hit],2)).toBe('');
    expect(check([hit],3)).toBe('');
    expect(check([hit],4)).toBe('AB');
  });
  beforeAll(async()=>{
    const builtin=(name:string)=>import(/* @vite-ignore */ name);
    const {createRequire}=await builtin('node:module'),{readFileSync}=await builtin('node:fs');
    const req=createRequire(import.meta.url);
    for(const mode of ['reader','writer'] as const){
      const wasmBinary=new Uint8Array(readFileSync(req.resolve('zxing-wasm/'+mode+'/zxing_'+mode+'.wasm')));
      await (mode==='reader'?reader:writer).prepareZXingModule({overrides:{wasmBinary:wasmBinary.buffer as ArrayBuffer},fireImmediately:true});
    }
  });
  it.each([['EAN13','4006381333931'],['EAN8','96385074'],['UPCA','036000291452'],['Code128','00012345678901234567'],['Code39','TEST-01']] as const)('decodes %s pixels',async(format,code)=>{
    const {symbol}=await writer.writeBarcode(code,{format});
    const width=symbol!.width*3+100,height=120;
    const data=new Uint8ClampedArray(width*height*4).fill(255);
    for(let y=10;y<110;y++)for(let x=50;x<width-50;x++){
      const i=(y*width+x)*4;
      data.fill(symbol!.data[Math.floor((x-50)/3)],i,i+3);
    }
    const hits=await reader.readBarcodes({data,width,height} as ImageData,{formats:['EAN13','EAN8','UPCA','Code128','Code39','Code93','ITF','Codabar']});
    expect(hits).toHaveLength(1);
    const hit=hits[0],item={sessionId:1,productCode:'AB'} as CountSessionItem;
    expect(valid(hit.text,hit.format)).toBe(true);
    const products=[{barcode:code,productCode:'AB'}];
    expect(scanIndex(products,[item],1)(hit.text,format==='UPCA')).toBe(item);
    if(format==='UPCA')expect(scanIndex([...products,{barcode:'0'+code,productCode:'CD'}],[item],1)(hit.text,true)).toContain('ซ้ำ');
  });
});
