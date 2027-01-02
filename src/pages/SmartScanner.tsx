import {useLayoutEffect,useRef,useState} from 'react';
import {X} from 'lucide-react';
import type {CountSessionItem} from '../types';
import {startScan,type Controls} from './scanEngine';

type Props={lookup:(code:string,retail?:boolean)=>CountSessionItem|string;onPick:(item:CountSessionItem)=>void;onClose:()=>void};
function feedback(){
  navigator.vibrate?.(55);
  if(!window.AudioContext)return;
  const audio=new AudioContext(),tone=audio.createOscillator(),volume=audio.createGain();
  volume.gain.value=.05;tone.frequency.value=940;
  tone.connect(volume).connect(audio.destination);
  tone.start();tone.stop(audio.currentTime+.09);
  window.setTimeout(()=>void audio.close(),400);
}
export function SmartScanner(props:Props){
  const [legacy,setLegacy]=useState(()=>{try{return localStorage.getItem('stock-scan-legacy')==='1'}catch{return false}});
  return <Camera key={String(legacy)} {...props} legacy={legacy} toggle={()=>{
    try{localStorage.setItem('stock-scan-legacy',legacy?'0':'1')}catch{/* private mode */}
    setLegacy(!legacy);
  }}/>;
}
function Camera(props:Props&{legacy:boolean;toggle:()=>void}){
  const video=useRef<HTMLVideoElement>(null),latest=useRef(props),done=useRef(false),smart=useRef(true);
  const [message,status]=useState('กำลังเปิดกล้อง…'),[control,controls]=useState<Controls>();
  const [light,setLight]=useState(false),[auto,setAuto]=useState(true);
  const {legacy}=props,zoom=control?.caps.zoom;
  useLayoutEffect(()=>{latest.current=props});
  function pick(code:string,retail=false){
    if(done.current)return true;
    const item=latest.current.lookup(code,retail);
    if(typeof item==='string'){status(item);return false}
    done.current=true;
    try{feedback()}catch{/* optional */}
    latest.current.onPick(item);return true;
  }
  useLayoutEffect(()=>{
    const stop=startScan(video.current!,legacy,pick,status,controls,()=>smart.current,setLight);
    const hide=()=>{stop();latest.current.onClose()};
    window.addEventListener('pagehide',hide);
    return ()=>{window.removeEventListener('pagehide',hide);stop()};
  },[legacy]);
  return <div className="modal-backdrop barcode-scanner-backdrop" role="dialog" aria-modal="true" aria-label="สแกนบาร์โค้ด">
    <div className="modal-card barcode-scanner-card" style={{maxHeight:'95dvh',overflowY:'auto'}}>
      <div className="barcode-scanner-head"><div><h2>สแกนบาร์โค้ด</h2><p>วางรหัสเดียวในกรอบ · ตรวจสินค้าก่อนนับ</p></div>
        <button className="barcode-scanner-close" aria-label="ปิด" onClick={props.onClose}><X/></button></div>
      <div className="barcode-video-wrap"><video ref={video} muted playsInline autoPlay/></div>
      <p role="status" style={{paddingBlock:10}}>{message}</p>
      <div className="flex flex-wrap items-center gap-3">
        {control?.caps.torch&&<>
          <button className="btn-secondary" onClick={async()=>{smart.current=false;setAuto(false);if(!await control.change('torch',!light))status('อุปกรณ์ไม่รองรับไฟฉาย')}}>{light?'ปิด':'เปิด'}ไฟฉาย</button>
          <label><input type="checkbox" checked={auto} onChange={e=>{smart.current=e.target.checked;setAuto(e.target.checked)}}/> ไฟอัตโนมัติ</label>
        </>}
        {zoom&&zoom.max>zoom.min&&<label>ซูม <input type="range" min={zoom.min} max={zoom.max} step={zoom.step||.1} defaultValue={1} onChange={e=>void control?.change('zoom',Number(e.target.value))}/></label>}
      </div>
      <form className="flex gap-2 my-3" onSubmit={e=>{e.preventDefault();pick(String(new FormData(e.currentTarget).get('code')||''))}}>
        <input className="min-w-0 flex-1 border rounded-xl p-2" name="code" aria-label="กรอกรหัส" placeholder="กรอกรหัสเอง" autoCapitalize="none" autoComplete="off" required/>
        <button className="btn-primary">ค้นหา</button>
      </form>
      <button className="underline text-sm" onClick={props.toggle}>{legacy?'ใช้กล้องอัจฉริยะ':'สลับไปใช้ตัวอ่านเดิม'}</button>
    </div>
  </div>;
}
