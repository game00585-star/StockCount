import {it,expect} from 'vitest';
import {diffRows} from './supabaseSync';
import {encodePhoto} from './photoCodec';
it('only sends changed records, preserving codes and explicit deletes',()=>{
  expect(diffRows({'001':1,B:2,C:3},{'001':5,B:2,D:4})).toEqual({'001':5,C:null,D:4});
});
it('falls back to JPEG when WebP is unavailable',async()=>{
  const canvas={toBlob:(cb:BlobCallback)=>cb(new Blob([],{type:'image/png'})),toDataURL:()=> 'data:image/jpeg;base64,AA=='};
  expect(await encodePhoto(canvas as unknown as HTMLCanvasElement)).toContain('image/jpeg');
});
