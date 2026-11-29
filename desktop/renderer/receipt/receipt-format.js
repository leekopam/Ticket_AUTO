/* 기존 ReceiptCanvasDocument v1의 휴대용 JSON 경계. 실제 앱 설정·디스크 경로에는 접근하지 않는다. */
(() => {
  const tags=['order_number','buyer_name','buyer_phone','seat','goods_lines','ticket_lines','url','event_title','qr_payload','show_logo','show_qr','logo_path','etc_lines','(없음)'];
  const fonts=['malgun','gulim','batang','nanumgothic','arial','times','calibri','comic','georgia','verdana','consolas','impact'];
  const scriptBase=new URL('.',document.currentScript.src);
  const fail=message=>{throw Error(message);};
  const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
  const number=(v,min,max)=>typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max;
  const string=(v,max)=>typeof v==='string'&&v.length<=max;
  async function imageData(src) {
    if(src==='assets/receipt-logo.png') {
      const response=await fetch(new URL(src,scriptBase),{credentials:'omit'});
      if(!response.ok)fail('기본 로고를 읽지 못했어요. 로고 파일을 다시 선택해주세요.');
      const blob=await response.blob();
      src=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(Error('로고를 읽지 못했어요.'));reader.readAsDataURL(blob);});
    }
    if(!string(src,750000)||!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(src))fail('로고는 PNG·JPEG·WebP가 내장된 휴대용 JSON이어야 해요. 외부 이미지 경로는 읽지 않습니다.');
    const [header,body]=src.split(',');let bitmap;
    try {
      const bytes=Uint8Array.from(atob(body),c=>c.charCodeAt(0));
      bitmap=await createImageBitmap(new Blob([bytes],{type:header.slice(5,header.indexOf(';'))}));
      if(bitmap.width*bitmap.height>12000000)fail('내장 로고가 너무 커요. 1200만 화소 이하로 줄여주세요.');
    } catch(error) { fail(/[가-힣]/.test(error.message)?error.message:'내장 로고를 해석하지 못했어요. PNG·JPEG·WebP 파일을 확인해주세요.'); }
    finally { bitmap?.close(); }
    return src;
  }
  async function read(doc,settings) {
    if(!object(doc)||doc.version!==1||!object(doc.meta)||!Array.isArray(doc.elements))fail('지원하는 앱 양식은 version 1 / meta / elements가 있는 JSON입니다.');
    const m=doc.meta,w=m.paper_width==='58'?384:576;
    // 기존 앱은 요소에 맞춰 캔버스 높이를 늘렸다. 저장된 높이보다 아래에 있는 요소가 있으면 높이를 늘려 읽고,
    // 폭을 넘는 요소는 편집기가 용지 안으로 맞춘다(읽기 실패로 기본 배치를 띄워 기존 양식을 덮어쓰지 않게).
    const bottom=Math.max(0,...doc.elements.filter(object).map(e=>(Number(e.y)||0)+(Number(e.h)||0)));
    const height=Math.max(120,Number.isFinite(m.canvas_height_px)?m.canvas_height_px:900,bottom);
    if(!['58','80'].includes(m.paper_width)||!string(m.name,100)||height>2400||doc.elements.length>100)fail('양식의 용지 폭·높이·요소 수를 확인해주세요. 58/80mm, 높이 2400px 이하, 최대 100개를 지원해요.');
    const preview=doc.ticket_preview;
    if(preview!==undefined&&(!object(preview)||preview.version!==1))fail('지원하지 않는 시안 설정 버전입니다.');
    const ids=new Set(),items=[];
    for(const e of doc.elements) {
      if(!object(e)||!string(e.id,100)||!e.id||ids.has(e.id)||!['text','divider','image','qr'].includes(e.type)||!['left','center','right'].includes(e.align??'left'))fail('요소 종류·ID·정렬을 확인해주세요.');
      ids.add(e.id);
      if(!['x','y'].every(k=>number(e[k],0,2400))||!['w','h'].every(k=>number(e[k],1,2400)))fail('요소 위치·크기 값이 올바르지 않아요. 원본 양식을 확인해주세요.');
      if(!number(e.font_size??22,8,128)||typeof(e.visible??true)!=='boolean'||typeof(e.bold??false)!=='boolean'||typeof(e.preserve_ratio??true)!=='boolean'||!fonts.includes(e.font_family??'malgun')||!['solid','dashed','dotted'].includes(e.line_style??'solid')||!number(e.line_thickness??1,1,8)||!number(e.box_size??4,1,64))fail('요소의 글꼴·크기·표시·구분선 설정을 지원하지 않아요.');
      const tag=e.visibility_tag??'';
      if(!string(tag,100)||tag&&!tags.includes(tag)||!['text_template','data_template'].every(k=>string(e[k]??'',512)))fail('조건 필드 또는 문구 길이를 확인해주세요.');
      const item={id:e.id,kind:e.type,x:e.x,y:e.y,w:e.w,h:e.h,text:e.type==='qr'?(e.data_template??''):(e.text_template??''),size:e.font_size??22,bold:e.bold??false,align:e.align??'left',font:e.font_family??'malgun',visible:e.visible??true,ratio:e.preserve_ratio??true,visibilityTag:tag,lineStyle:e.line_style??'solid',lineThickness:e.line_thickness??1,boxSize:e.box_size??4,qrSquare:e.type!=='qr'||e.w===e.h};
      item.assetPath=e.asset_path??'';
      item.otherTemplate=(e.type==='qr'?e.text_template:e.data_template)??'';
      if(item.kind==='image') {
        let src=e.embedded_data??'';
        if(src&&!src.startsWith('data:'))src='data:image/png;base64,'+src;
        item.src=await imageData(src);
      }
      items.push(item);
    }
    return {name:m.name,width:Number(m.paper_width),height,settings:{...settings,...(object(preview?.settings)?preview.settings:{}),autoPrint:settings.autoPrint},items};
  }
  async function write(model) {
    const elements=[],width=model.width===58?384:576,height=Math.round(model.height);
    for(const [index,i] of model.items.entries()) {
      const w=Math.min(width,Math.max(1,Math.round(i.w))),h=Math.min(height,Math.max(1,Math.round(i.h)));
      elements.push({
      id:i.id||`preview_${index}`,type:i.kind,x:Math.min(width-w,Math.max(0,Math.round(i.x))),y:Math.min(height-h,Math.max(0,Math.round(i.y))),w,h,align:i.align,visible:i.visible,
      text_template:i.kind==='qr'?(i.otherTemplate??''):i.text,font_size:i.size,bold:i.bold,
      asset_path:i.assetPath??'',embedded_data:i.kind==='image'?await imageData(i.src):'',preserve_ratio:i.ratio,
      data_template:i.kind==='qr'?i.text:(i.otherTemplate??''),box_size:i.boxSize??4,font_family:i.font,
      line_style:i.lineStyle,line_thickness:i.lineThickness,visibility_tag:i.visibilityTag||''
    });
    }
    const {autoPrint,...settings}=model.settings;
    return {version:1,meta:{name:model.name||'D 영수증 양식',paper_width:String(model.width),canvas_width_px:width,canvas_height_px:height},elements,ticket_preview:{version:1,settings}};
  }
  window.ReceiptFormat=Object.freeze({read,write,tags});
})();
