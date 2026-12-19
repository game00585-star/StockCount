export async function encodePhoto(canvas:HTMLCanvasElement){
  for(const quality of [.76,.65,.55,.45,.35]){
    const blob=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,'image/webp',quality));
    if(!blob||blob.type!=='image/webp'){
      const jpeg=canvas.toDataURL('image/jpeg',quality);
      if(jpeg.length<=600000)return jpeg;
    }else if(blob.size<=450000){
      return new Promise<string>((resolve,reject)=>{
        const reader=new FileReader();
        reader.onload=()=>resolve(String(reader.result));
        reader.onerror=()=>reject(reader.error);
        reader.readAsDataURL(blob);
      });
    }
  }
  throw Error('รูปภาพใหญ่เกินไป กรุณาถ่ายใหม่ในระยะใกล้');
}
export async function excelPhotos<T extends {photoDataUrl:string}>(rows:T[]){
  const output:T[]=[];
  for(const row of rows){
    if(!row.photoDataUrl.startsWith('data:image/webp;')){output.push(row);continue}
    const image=new Image();
    image.src=row.photoDataUrl;
    await image.decode();
    const canvas=document.createElement('canvas');
    canvas.width=image.naturalWidth;canvas.height=image.naturalHeight;
    const context=canvas.getContext('2d');
    if(!context)throw Error('เตรียมรูป Excel ไม่สำเร็จ');
    context.drawImage(image,0,0);
    output.push({...row,photoDataUrl:canvas.toDataURL('image/jpeg',.88)});
    canvas.width=0;
  }
  return output;
}
