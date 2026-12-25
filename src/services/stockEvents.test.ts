import {expect,it,vi} from 'vitest';
import {stockEvents} from './stockEvents';
it('checks at join, on change and after reconnect, and stops at logout',()=>{
  vi.useFakeTimers();
  const sockets:Mock[]=[];
  class Mock {
    constructor(){sockets.push(this)}
    readyState=1;
    send=vi.fn();
    onopen=()=>{};
    onmessage=(_e:{data:string})=>{};
    onclose=()=>{};
    close(){this.onclose()}
    emit(data:object){this.onmessage({data:JSON.stringify({topic:'realtime:stock-updates-v1',...data})})}
  }
  vi.stubGlobal('WebSocket',Mock);
  const check=vi.fn();
  const events=stockEvents('https://example.test','test',()=> 'test',check,vi.fn());
  try{
    const ws=sockets[0];ws.onopen();
    const join=JSON.parse(ws.send.mock.calls[0][0]);
    expect(join.payload.config.private).toBe(true);
    ws.emit({event:'phx_reply',ref:join.ref,payload:{status:'ok'}});
    ws.emit({event:'broadcast',payload:{event:'changed'}});
    expect(check).toHaveBeenCalledTimes(2);
    ws.close();vi.advanceTimersByTime(3000);
    const next=sockets[1];next.onopen();
    next.emit({event:'phx_reply',ref:JSON.parse(next.send.mock.calls[0][0]).ref,payload:{status:'ok'}});
    expect(check).toHaveBeenCalledTimes(3);
    events.stop();vi.advanceTimersByTime(60000);
    expect(sockets).toHaveLength(2);
  }finally{events.stop();vi.unstubAllGlobals();vi.useRealTimers()}
});
