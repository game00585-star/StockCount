import {prepareZXingModule,readBarcodes} from 'zxing-wasm/reader';
import wasm from 'zxing-wasm/reader/zxing_reader.wasm?url';
import {improve} from './scanCore';

const ready=prepareZXingModule({overrides:{locateFile:()=>wasm},fireImmediately:true});
ready.catch(()=>self.postMessage(null));
self.onmessage=async({data:{frame,mode,dark}})=>{
  try{
    await ready;
    const results=await readBarcodes(mode===1||mode===3?improve(frame,dark,mode===3):frame,{
      formats:['EAN13','EAN8','UPCA','Code128','Code39','Code93','ITF','Codabar'],
      tryRotate:true,tryHarder:mode>0,tryInvert:mode>=2,maxNumberOfSymbols:4,
      minLineCount:2
    });
    self.postMessage(results.map(r=>({code:r.text,format:r.format})));
  }catch{self.postMessage(null)}
};
