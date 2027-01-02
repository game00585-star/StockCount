import {BrowserMultiFormatReader} from '@zxing/browser';
import {gate,improve,type Hit} from './scanCore';
type Caps=MediaTrackCapabilities&{zoom?:{min:number;max:number;step:number};torch?:boolean;focusMode?:string[];exposureMode?:string[]};
export type Controls={caps:Caps;change:(name:string,value:number|boolean)=>Promise<boolean>};
type Detector={detect:(canvas:HTMLCanvasElement)=>Promise<{rawValue:string;format:string}[]>};
type Native={new(options:{formats:string[]}):Detector;getSupportedFormats:()=>Promise<string[]>};
const formats=['ean_13','ean_8','upc_a','code_128','code_39','code_93','itf','codabar'];
const legacyFormats:Record<number,string>={1:'Codabar',2:'Code39',3:'Code93',4:'Code128',6:'EAN8',7:'EAN13',8:'ITF',14:'UPCA'};

export function startScan(video:HTMLVideoElement,legacy:boolean,onCode:(code:string,retail:boolean)=>boolean,
  status:(s:string)=>void,controls:(c:Controls)=>void,smart:()=>boolean,light:(v:boolean)=>void){
  let ended=false,stream:MediaStream|undefined,worker:Worker|undefined,detector:Detector|undefined;
  let timer=0,frameId=0,watchdog=0,finish:((hits:Hit[]|null)=>void)|undefined;
  const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d',{willReadFrequently:true})!;
  const reader=new BrowserMultiFormatReader(),confirm=gate();
  const stop=()=>{
    ended=true;
    clearTimeout(timer);clearTimeout(watchdog);
    if(frameId)video.cancelVideoFrameCallback?.(frameId);
    worker?.terminate();finish?.(null);
    stream?.getTracks().forEach(t=>t.stop());
    if(video.srcObject===stream)video.srcObject=null;
  };
  function disableWorker(){
    worker?.terminate();worker=undefined;finish?.(null);
  }
  if(!legacy){
    try{
      worker=new Worker(new URL('./scan.worker.ts',import.meta.url),{type:'module'});
      worker.onmessage=e=>e.data===null?disableWorker():finish?.(e.data);
      worker.onerror=disableWorker;
    }catch{disableWorker()}
    const NativeAPI=(window as Window&{BarcodeDetector?:Native}).BarcodeDetector;
    if(NativeAPI?.getSupportedFormats)void Promise.resolve().then(()=>NativeAPI.getSupportedFormats()).then(s=>{
      const supported=formats.filter(f=>s.includes(f));
      if(supported.length&&!ended)detector=new NativeAPI({formats:supported});
    }).catch(()=>{});
  }
  async function decode(frame:ImageData,mode:number,dark:boolean,native:boolean):Promise<Hit[]>{
    if(native&&detector){
      const started=performance.now();
      let timeout=0;
      try{
        const hits=await Promise.race([detector.detect(canvas),new Promise<never>((_,reject)=>{timeout=window.setTimeout(reject,450)})]);
        if(performance.now()-started>140)detector=undefined;
        return hits.map(h=>({code:h.rawValue,format:h.format}));
      }catch{detector=undefined;return []}finally{clearTimeout(timeout)}
    }
    if(worker){
      const hits=await new Promise<Hit[]|null>(resolve=>{
        finish=value=>{clearTimeout(watchdog);finish=undefined;resolve(value)};
        watchdog=window.setTimeout(disableWorker,3500);
        try{worker!.postMessage({frame,mode,dark},[frame.data.buffer])}catch{disableWorker()}
      });
      return hits||[];
    }
    try{
      if(mode===1||mode===3)ctx.putImageData(improve(frame,dark,mode===3),0,0);
      const r=reader.decodeFromCanvas(canvas);
      return [{code:r.getText(),format:legacyFormats[r.getBarcodeFormat()]||'unknown'}];
    }catch{return []}
  }
  async function begin(){
    const devices=navigator.mediaDevices;
    const open=(video:MediaTrackConstraints|true)=>devices.getUserMedia({audio:false,video});
    let source:MediaStream;
    try{source=await open({facingMode:{ideal:'environment'},width:{ideal:1280},height:{ideal:720}})}
    catch(e){if((e as Error).name==='NotAllowedError')throw e;source=await open(true)}
    if(ended){source.getTracks().forEach(t=>t.stop());return}
    stream=source;
    const track=source.getVideoTracks()[0],caps:Caps=track.getCapabilities?.()||{};
    let flash=false;
    async function change(name:string,value:boolean|number|string){
      if(ended||!(name in caps))return false;
      try{
        await track.applyConstraints({advanced:[{[name]:value}]});
        if(name==='torch'&&!ended){flash=Boolean(value);light(flash)}
        return true;
      }catch{return false}
    }
    for(const key of ['focusMode','exposureMode'] as const)if(caps[key]?.includes('continuous'))await change(key,'continuous');
    if(ended)return;
    controls({caps,change});
    video.srcObject=source;await video.play();
    if(ended)return;
    let attempt=0,dims=false,darkFrames=0,lastLight=-10000,delay=65,lastTime=-1;
    function next(){
      if(ended)return;
      timer=window.setTimeout(()=>{
        if(video.requestVideoFrameCallback)frameId=video.requestVideoFrameCallback(()=>void scan());
        else void scan();
      },delay);
    }
    async function scan(){
      if(ended)return;
      if(document.hidden||video.readyState<2||video.currentTime===lastTime){next();return}
      lastTime=video.currentTime;
      const start=performance.now();
      let pause=0;
      try{
        const mode=legacy||attempt<4?0:([0,1,0,2,1,3] as const)[attempt%6];
        const vw=video.videoWidth,vh=video.videoHeight;
        // Match object-fit: cover, cropping all pixels outside the visible reticle.
        const zoom=attempt>=12&&mode===3?1.32:1;
        const visibleW=Math.min(vw,vh*4/3)/zoom,rw=visibleW*.84,rh=visibleW*.48;
        const width=Math.min(mode>=2?1500:860,Math.round(rw)),height=Math.round(width*rh/rw);
        if(canvas.width!==width){canvas.width=width;canvas.height=height}
        ctx.fillStyle='#fff';ctx.fillRect(0,0,width,height);
        ctx.save();
        ctx.translate(width/2,height/2);
        if(mode===2)ctx.rotate((attempt%12<6?1:-1)*.16);
        ctx.drawImage(video,(vw-rw)/2,(vh-rh)/2,rw,rh,-width/2,-height/2,width,height);
        ctx.restore();
        const frame=ctx.getImageData(0,0,width,height);
        let sum=0,n=0,glare=0;
        for(let k=0;k<frame.data.length;k+=124){
          const y=frame.data[k+1];sum+=y;n++;if(y>248)glare++;
        }
        const dark=sum/n<65;
        darkFrames=dark?darkFrames+1:0;
        if(caps.torch&&smart()&&!flash&&darkFrames>=5&&start-lastLight>6000){
          lastLight=start;await change('torch',true);
        }
        if(!dims&&attempt>=12&&(caps.width?.max||0)>=1920&&(caps.height?.max||0)>=1080){
          dims=true;
          await track.applyConstraints({width:{ideal:1920},height:{ideal:1080}}).catch(()=>{});
        }
        if(ended)return;
        const hits=await decode(frame,mode,dark,mode===0&&attempt%2===0);
        if(ended)return;
        const code=confirm(hits,performance.now());
        attempt++;
        if(code){
          if(onCode(code,/^(EAN[_-]?13|UPC[_-]?A)$/i.test(hits[0].format))){stop();return}
          pause=1200;attempt=0;
        }else status(hits.length>1?'พบหลายรหัส · ให้เหลือเพียงหนึ่งรหัสในกรอบ':
          hits.length?'กำลังยืนยันรหัส…':glare/n>.3?'แสงสะท้อน · ลองเอียงกล้องเล็กน้อย':
          dark?'แสงน้อย · กำลังปรับภาพ':attempt>4?'กำลังปรับภาพ · ถือกล้องให้นิ่ง':'กำลังค้นหาบาร์โค้ด…');
      }catch{if(!ended)status('อ่านภาพไม่ได้ · ลองกรอกรหัสเอง')}
      delay=pause||Math.min(350,Math.max(50,(performance.now()-start)*.65));
      next();
    }
    next();
  }
  void begin().catch(e=>{
    if(!ended)status(e?.name==='NotAllowedError'?'กรุณาอนุญาตกล้อง หรือกรอกรหัสเอง':'เปิดกล้องไม่ได้ · กรอกรหัสเองได้');
    stop();
  });
  return stop;
}
