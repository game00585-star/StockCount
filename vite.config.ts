import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  server:{host:'0.0.0.0',port:5173,strictPort:true,allowedHosts:['.app.github.dev']},
  preview:{host:'0.0.0.0',port:4173},
  plugins:[
    react(),
    tailwindcss(),
    {
      name:'stock-scanner-cache',apply:'build',enforce:'post',
      generateBundle(_,bundle){
        const files=['/icon.svg',...Object.keys(bundle).filter(k=>k.startsWith('assets/')).map(k=>'/'+k)];
        this.emitFile({type:'asset',fileName:'manifest.webmanifest',source:JSON.stringify({
          name:'Audit Stock Count',short_name:'Audit Stock',start_url:'/',display:'standalone',
          icons:[{src:'/icon.svg',sizes:'any',type:'image/svg+xml'}]
        })});
        this.emitFile({type:'asset',fileName:'sw.js',source:[
          'const files='+JSON.stringify(files)+',name="audit-scan-v1-"+files.join("|");',
          'self.addEventListener("install",e=>e.waitUntil(caches.open(name).then(c=>c.addAll(files.concat("/manifest.webmanifest")))));',
          'self.addEventListener("activate",e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith("audit-scan-")&&k!==name).map(k=>caches.delete(k)))).then(()=>clients.claim())));',
          'self.addEventListener("fetch",e=>{const u=new URL(e.request.url);if(e.request.method==="GET"&&u.origin===location.origin&&files.includes(u.pathname)&&!u.search)e.respondWith(caches.open(name).then(c=>c.match(e.request)).then(r=>r||fetch(e.request)))})'
        ].join('\n')});
      }
    }
  ]
});
