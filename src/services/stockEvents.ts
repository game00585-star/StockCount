// Supabase Realtime v1. Broadcast only invalidates the cache; never trust event data.
export function stockEvents(host:string,key:string,getToken:()=>string,check:()=>void,state:(connected:boolean)=>void){
  const topic='realtime:stock-updates-v1';
  let socket:WebSocket|undefined,stopped=false,joined=false,attempt=0,seq=0;
  let reconnect:ReturnType<typeof setTimeout>,watch:ReturnType<typeof setInterval>;
  function retry(){
    if(stopped)return;
    joined=false;
    state(false);
    clearInterval(watch);
    reconnect=setTimeout(connect,Math.min(60000,1500*2**attempt++)+Math.random()*500);
  }
  function connect(){
    if(stopped||!getToken())return;
    let ws:WebSocket;
    try{ws=new WebSocket(host.replace(/^https:/,'wss:')+'/realtime/v1/websocket?apikey='+encodeURIComponent(key)+'&vsn=1.0.0')}
    catch{retry();return}
    socket=ws;
    let heartbeat='';
    const join=String(++seq);
    const send=(event:string,payload:object,ref:string)=>ws.send(JSON.stringify({
      topic:event==='heartbeat'?'phoenix':topic,event,payload,ref
    }));
    ws.onopen=()=>{
      if(!stopped)send('phx_join',{access_token:getToken(),config:{private:true,broadcast:{ack:false,self:false},presence:{enabled:false,key:''},postgres_changes:[]}},join);
    };
    ws.onmessage=e=>{
      if(stopped||socket!==ws)return;
      let msg;
      try{msg=JSON.parse(e.data)}catch{return}
      if(msg?.event==='phx_reply'&&msg.topic==='phoenix'&&msg.ref===heartbeat){heartbeat='';return}
      if(msg?.topic!==topic)return;
      if(msg.event==='phx_reply'&&msg.ref===join){
        if(msg.payload?.status!=='ok'){ws.close();return}
        joined=true;attempt=0;state(true);check();
      }else if(joined&&msg.event==='broadcast'&&msg.payload?.event==='changed')check();
      else if(['phx_close','phx_error'].includes(msg.event)||msg.payload?.status==='error')ws.close();
    };
    ws.onerror=()=>ws.close();
    ws.onclose=()=>{if(socket===ws)retry()};
    watch=setInterval(()=>{
      if(!joined||heartbeat||ws.readyState!==1){ws.close();return}
      heartbeat=String(++seq);
      send('heartbeat',{},heartbeat);
    },20000);
  }
  connect();
  return {
    refresh(){if(joined&&socket?.readyState===1)socket.send(JSON.stringify({topic,event:'access_token',payload:{access_token:getToken()},ref:String(++seq)}))},
    stop(){stopped=true;clearTimeout(reconnect);clearInterval(watch);socket?.close()}
  };
}
