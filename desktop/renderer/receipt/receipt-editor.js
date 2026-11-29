// 앱 이관본: 저장·출력 설정·보관 양식은 window.ticketReceiptBackend(screens/receipt.js)를 거쳐 백엔드에 저장한다.
(() => {
  const $ = id => document.getElementById(id), paper = $('receipt-paper');
  const backend = window.ticketReceiptBackend;
  if (!paper || !backend) return;
  const { signal } = backend;
  const receiptType = backend.kind;
  const key = 'ticket-linear-receipt-preview-v1' + (receiptType === 'product' ? ':product' : '');
  const draftKey = key + ':draft';
  // 캔버스 예시 문구는 현재 명단의 실제 상품 이름으로 채운다(없으면 예시 이름).
  const sampleProducts = (backend.products.length ? backend.products : ['입장권','키링']).slice(0,6).map(name=>[name,1]);
  // 출력 설정(프린터·입장권 분류)은 두 양식이 함께 쓰는 실제 앱 설정이다.
  let output = {printer: backend.settings.printer_name || '', tickets: [...(backend.settings.ticket_product_names || [])]};
  function outputControls() {
    $('receipt-printer').value = output.printer;
    document.querySelectorAll('[data-ticket-product]').forEach(input=>{input.checked=output.tickets.includes(input.dataset.ticketProduct);});
  }
  function changeOutput() {
    const next={printer:$('receipt-printer').value,tickets:Array.from(document.querySelectorAll('[data-ticket-product]:checked'),input=>input.dataset.ticketProduct)};
    backend.saveSettings({printer_name:next.printer,ticket_product_names:next.tickets})
      .then(()=>{output=next;draw();say('');})
      .catch(error=>{outputControls();say(error.message);});
  }
  outputControls();
  // 저장된 프린터가 이 PC에 없으면 기본 프린터(없으면 첫 프린터)로 바꿔 저장한다(기존 앱과 같음). 없는 이름으로 출력하다 실패하지 않게 한다.
  if(backend.printerNames?.length && !backend.printerNames.includes(output.printer)){
    const fallback=backend.printerNames.includes(backend.defaultPrinter)?backend.defaultPrinter:backend.printerNames[0];
    $('receipt-printer').value=fallback;
    backend.saveSettings({printer_name:fallback}).then(()=>{output.printer=fallback;}).catch(error=>{outputControls();say(error.message);});
  }
  $('receipt-printer').addEventListener('change',changeOutput);
  document.querySelectorAll('[data-ticket-product]').forEach(input=>input.addEventListener('change',changeOutput));
  $('receipt-type').value=receiptType;
  $('receipt-type').addEventListener('change',()=>{
    if(dirty && !stash()){ $('receipt-type').value=receiptType;return; }
    backend.switchKind($('receipt-type').value);
  });
  const MAX_ITEMS = 100, MAX_IMAGE_DATA = 750000;
  const defaults = {eventTitle:'행사 상품 수령증',dpi:300,marginTop:0,marginBottom:0,qrTemplate:'{{order_number}}|{{url}}',autoPrint:true,productReceipt:false,showLogo:true,showQr:true};
  const fonts = {malgun:'"Malgun Gothic",sans-serif',gulim:'Gulim,sans-serif',batang:'Batang,serif',nanumgothic:'NanumGothic,sans-serif',arial:'Arial,sans-serif',times:'"Times New Roman",serif',calibri:'Calibri,sans-serif',comic:'"Comic Sans MS",cursive',georgia:'Georgia,serif',verdana:'Verdana,sans-serif',consolas:'Consolas,monospace',impact:'Impact,sans-serif'};
  let model = {width:80,height:640,settings:{...defaults},items:[
    {kind:'image',text:'행사 로고',src:'assets/receipt-logo.png',x:216,y:24,w:144,h:72,size:20,bold:false,align:'center',ratio:true},
    {kind:'text',text:'행사 상품 수령증',x:24,y:112,w:528,h:44,size:28,bold:true,align:'center'},
    {kind:'text',text:'김하늘 · DEMO-001',x:24,y:172,w:528,h:44,size:20,bold:true,align:'left'},
    {kind:'divider',text:'구분선',x:24,y:228,w:528,h:16,size:20,bold:false,align:'left'},
    {kind:'text',text:'{{goods_lines}}',x:24,y:268,w:528,h:80,size:20,bold:false,align:'left'},
    {kind:'qr',text:'{{qr_payload}}',x:216,y:368,w:144,h:144,size:20,bold:false,align:'center',qrSquare:true},
    {kind:'text',text:'방문해주셔서 감사합니다.',x:24,y:548,w:528,h:44,size:20,bold:false,align:'center'}]};
  if (receiptType==='product') {
    model.name='상품 수령용 양식';
    model.items.find(item=>item.text==='행사 상품 수령증').text='상품 수령증';
    model.items=model.items.filter(item=>item.kind!=='qr');
  }
  // 실제 앱 캔버스와 같은 50단계 되돌리기·다시 실행 묶음
  const HISTORY_LIMIT=50, NUDGE_GROUP_MS=500;
  let selected=0, undoStack=[], redoStack=[], lastNudge=0, drag=null, uploadRequest=0, importRequest=0, editRevision=0, sample='full', dirty=false, hasSaved=false;
  const printKey='ticket-preview-v3:linear';
  paper.closest('.receipt-editor').addEventListener('input',event=>{if(!event.target.closest('.receipt-import-dialog'))editRevision++;});
  const say = text => $('editor-status').textContent=text;
  const width = () => model.width===58?384:576;
  const clamp = (value,min,max) => Math.max(min,Math.min(max,Number(value)||0));
  const isGraphic = item => ['image','qr'].includes(item.kind);
  const safeSource = src => src==='assets/receipt-logo.png' || /^data:image\/(png|jpeg|webp);base64,[a-zA-Z0-9+/=]+$/.test(src);
  function normalize(saved) {
    if (!saved || ![58,80].includes(saved.width) || !Array.isArray(saved.items) || saved.items.length>MAX_ITEMS) throw Error('잘못된 영수증 데이터');
    if (!saved.items.every(i=>i && ['text','divider','image','qr'].includes(i.kind) && typeof i.text==='string' && i.text.length<=512 && ['left','center','right'].includes(i.align) && ['x','y','w','size'].every(k=>Number.isFinite(i[k])) && typeof i.bold==='boolean' && (i.h===undefined || Number.isFinite(i.h)) && (i.src===undefined || typeof i.src==='string' && i.src.length<=MAX_IMAGE_DATA && safeSource(i.src)))) throw Error('잘못된 요소 데이터');
    const settings={...defaults};
    if (saved.settings && typeof saved.settings==='object') {
      const s=saved.settings;
      for(const k of ['autoPrint','productReceipt','showLogo','showQr']) if(typeof s[k]==='boolean') settings[k]=s[k];
      if([180,203,300].includes(s.dpi)) settings.dpi=s.dpi;
      for(const k of ['marginTop','marginBottom']) if(Number.isFinite(s[k])) settings[k]=clamp(s[k],0,200);
      if(typeof s.eventTitle==='string') settings.eventTitle=s.eventTitle.slice(0,80);
      if(typeof s.qrTemplate==='string') settings.qrTemplate=s.qrTemplate.slice(0,512);
    }
    return {name:typeof saved.name==='string'?saved.name.slice(0,100):'D 영수증 양식',width:saved.width,height:clamp(saved.height??640,120,2400),settings,items:saved.items.map((i,index)=>({...i,id:typeof i.id==='string'?i.id:`preview_${Date.now()}_${index}`,visibilityTag:ReceiptFormat.tags.includes(i.visibilityTag)?i.visibilityTag:'',qrSquare:i.qrSquare!==false,font:fonts[i.font]?i.font:'malgun',h:clamp(i.h??(i.kind==='divider'?44:60),1,2400),visible:i.visible!==false,ratio:i.ratio!==false,lineStyle:['solid','dashed','dotted'].includes(i.lineStyle)?i.lineStyle:'solid',lineThickness:clamp(i.lineThickness??1,1,8)}))};
  }
  try { if(backend.initialModel) {model=normalize(backend.initialModel);hasSaved=true;} }
  catch { say('저장된 양식을 편집기에서 열지 못했어요. 기본 배치를 표시합니다. 저장하면 기존 양식을 덮어써요.'); }
  try { const draft=JSON.parse(sessionStorage.getItem(draftKey)); if(draft){dirty=true;model=normalize(draft);say('이 탭의 저장 전 초안을 복원했어요.');} }
  catch { say('초안을 불러오지 못했어요. 마지막 저장본을 확인해주세요.'); }
  model=normalize(model);
  const tagLabels={'(없음)':'기존 양식의 미연결 필드',order_number:'주문번호',buyer_name:'구매자 이름',buyer_phone:'연락처',seat:'좌석',goods_lines:'일반 상품',ticket_lines:'입장권',url:'주문 URL',event_title:'행사명',qr_payload:'QR 내용',show_logo:'로고 설정값 존재',show_qr:'QR 설정값 존재',logo_path:'로고 경로',etc_lines:'기타 문구'};
  for(const tag of ReceiptFormat.tags)$('visibility-tag').add(new Option(tagLabels[tag]||tag,tag));
  // 바로 저장하는 출력 설정(자동 출력·상품 영수증 추가 출력)은 앱 설정이 원본이다.
  // 되돌리기·초안·가져오기로 모델을 바꿔도 이 값은 앱 설정으로 다시 맞춘다(양식 저장이 옛 값으로 덮지 않게).
  function applyShared(settings) {
    if(typeof backend.settings.qr_scan_auto_print_enabled==='boolean')settings.autoPrint=backend.settings.qr_scan_auto_print_enabled;
    if(typeof backend.settings.print_product_receipt==='boolean')settings.productReceipt=backend.settings.print_product_receipt;
  }
  applyShared(model.settings);

  function stash(value=model) {
    editRevision++;dirty=true;updateSaveState();
    try { sessionStorage.setItem(draftKey,JSON.stringify(value)); return true; }
    catch { say('초안 보관에 실패했어요. 이미지를 줄이거나 저장을 눌러 주세요.'); return false; }
  }
  function changed(message) { if(stash()) say(message); }
  function updateSaveState() { $('save-state').textContent=dirty?'배치 · 저장 전':hasSaved?'배치 · 저장됨':'기본 배치 · 미저장'; }
  function pushUndo(snapshot) { undoStack.push(snapshot);if(undoStack.length>HISTORY_LIMIT)undoStack.shift();redoStack=[]; }
  function remember() { pushUndo(JSON.stringify(model)); }
  function restore(snapshot) { model=normalize(JSON.parse(snapshot));applyShared(model.settings);selected=Math.min(selected,model.items.length-1); }
  function undo() {
    if(!undoStack.length||drag)return;redoStack.push(JSON.stringify(model));restore(undoStack.pop());
    draw();changed(`되돌렸어요 · 남은 되돌리기 ${undoStack.length}단계`);
  }
  function redo() {
    if(!redoStack.length||drag)return;undoStack.push(JSON.stringify(model));restore(redoStack.pop());
    draw();changed(`다시 실행했어요 · 남은 다시 실행 ${redoStack.length}단계`);
  }
  function fit(item) {
    if(item.kind==='image'&&item.ratio){
      const scale=Math.min(clamp(item.w,1,width())/Math.max(1,item.w),model.height/Math.max(1,item.h));
      item.w=Math.max(1,item.w*scale);item.h=Math.max(0.1,item.h*scale);
    } else {
      item.w=clamp(item.w,1,width());item.h=clamp(item.h,1,model.height);
      if(item.kind==='qr'&&item.qrSquare)item.h=item.w=Math.min(item.w,model.height);
    }
    item.x=clamp(item.x,0,width()-item.w);item.y=clamp(item.y,0,model.height-item.h);item.size=clamp(item.size,8,128);
  }
  function resize(item,w,h,axis='w') {
    const ratio=item.w/item.h;
    w=Math.max(isGraphic(item)?32:60,Number(w)||0);h=Math.max(16,Number(h)||0);
    if(item.kind==='qr'&&item.qrSquare){if(axis==='h')w=h;h=w;}
    else if(item.kind==='image'&&item.ratio){if(axis==='h'){w=h*ratio;if(w<32){w=32;h=w/ratio;}}else h=w/ratio;}
    item.w=w;item.h=h;fit(item);
  }
  function clearSnapGuides() { paper.querySelectorAll('.receipt-snap-guide').forEach(n=>n.remove()); }
  function cancelDrag() {
    if(!drag)return false;
    model=JSON.parse(drag.before);applyShared(model.settings);
    if(drag.pushed){undoStack.pop();redoStack=drag.redo;}drag=null;
    clearSnapGuides();draw();
    paper.querySelector(`[data-index="${selected}"]`)?.focus({preventScroll:true});
    say('');return true;
  }
  function snap(item,resizing,bypass) {
    clearSnapGuides();
    if(bypass||!$('receipt-snap').checked)return;
    // Native editor uses an 8 logical-pixel threshold; display zoom does not change it.
    const targets={x:[0,width()/2,width()],y:[0,model.height/2,model.height,model.settings.marginTop,model.height-model.settings.marginBottom]};
    for(const other of model.items) {
      if(other===item||!visible(other))continue;
      targets.x.push(other.x,other.x+Math.floor(other.w/2),other.x+other.w);
      targets.y.push(other.y,other.y+Math.floor(other.h/2),other.y+other.h);
    }
    function nearest(axis,offset,size) {
      let best=null;
      for(const edge of resizing?[size]:[0,Math.floor(size/2),size])for(const target of targets[axis]) {
        const delta=target-offset-edge;
        if(Math.abs(delta)<=8&&(!best||Math.abs(delta)<Math.abs(best.delta)))best={delta,target};
      }
      return best;
    }
    const x=nearest('x',item.x,item.w),y=nearest('y',item.y,item.h);
    if(resizing) {
      const locked=item.kind==='qr'&&item.qrSquare||item.kind==='image'&&item.ratio;
      const axis=locked&&y&&(!x||Math.abs(y.delta)<Math.abs(x.delta))?'h':'w';
      resize(item,item.w+(x?.delta||0),item.h+(y?.delta||0),axis);
    } else {item.x+=x?.delta||0;item.y+=y?.delta||0;}
    fit(item);
    for(const [axis,match] of [['x',x],['y',y]]) {
      if(!match)continue;
      const offset=axis==='x'?item.x:item.y,size=axis==='x'?item.w:item.h;
      const edges=resizing?[offset+size]:[offset,offset+Math.floor(size/2),offset+size];
      if(!edges.some(n=>Math.abs(n-match.target)<.05))continue;
      const guide=document.createElement('span');guide.className='receipt-snap-guide';guide.dataset.axis=axis;guide.setAttribute('aria-hidden','true');
      guide.style[axis==='x'?'left':'top']=match.target+'px';paper.append(guide);
    }
  }
  function warnings() {
    const issues=[...paper.querySelectorAll('.receipt-element:not([hidden])')].flatMap(n=>{
      const out=n.offsetTop<model.settings.marginTop||n.offsetTop+n.offsetHeight>model.height-model.settings.marginBottom;
      return [out?'요소가 위·아래 여백에 걸려 있어요.':'',n.dataset.qrWarning||''].filter(Boolean);
    });
    $('layout-warning').textContent=[...new Set(issues)].join(' ');
  }
  function revealSelected() {
    const node=paper.querySelector(`[data-index="${selected}"]`),stage=paper.closest('.receipt-stage');
    if(!node||node.hidden)return;
    const n=node.getBoundingClientRect(),s=stage.getBoundingClientRect(),scale=s.width/stage.offsetWidth;
    if(n.bottom>s.bottom-16)stage.scrollTop+=(n.bottom-s.bottom+16)/scale;
    if(n.top<s.top+16)stage.scrollTop+=(n.top-s.top-16)/scale;
    if(n.right>s.right-16)stage.scrollLeft+=(n.right-s.right+16)/scale;
    if(n.left<s.left+16)stage.scrollLeft+=(n.left-s.left-16)/scale;
  }
  function context(doc=model,sampleMode=sample) {
    const data={order_number:'DEMO-001',buyer_name:'김하늘',buyer_phone:'010-0000-0001',seat:'A-12',goods_lines:'키링 1개\n포토카드 2개',ticket_lines:'입장권 1개',event_title:doc.settings.eventTitle,url:'https://example.invalid/order/DEMO-001',show_logo:doc.settings.showLogo,show_qr:doc.settings.showQr,logo_path:doc.items.some(i=>i.kind==='image')?'preview-logo':'',etc_lines:''};
    for(const [field,isTicket] of [['goods_lines',false],['ticket_lines',true]]) {
      data[field]=sampleProducts.filter(([name])=>output.tickets.includes(name)===isTicket).map(([name,count])=>name+' '+count+'개').join('\n');
    }
    if(sampleMode==='no-seat'||sampleMode==='empty')data.seat='';
    if(sampleMode==='no-goods'||sampleMode==='empty'){data.goods_lines='';data.ticket_lines='';}
    if(sampleMode==='empty'){data.buyer_phone='';data.url='';data.event_title='';}
    return data;
  }
  function resolvedContext(doc=model,sampleMode=sample) {
    const data=context(doc,sampleMode);data.qr_payload=doc.settings.qrTemplate.replace(/{{\s*(\w+)\s*}}/g,(_,name)=>data[name]??'');return data;
  }
  function substitute(value,doc=model,sampleMode=sample) {
    const data=resolvedContext(doc,sampleMode);
    return value.replace(/{{\s*(\w+)\s*}}/g,(_,name)=>data[name]??'');
  }
  function hiddenReason(item,doc=model,sampleMode=sample) {
    if(!item.visible)return '숨김 · 요소 표시 꺼짐';
    if(item.kind==='image'&&!doc.settings.showLogo)return '숨김 · 출력 설정의 로고 표시 꺼짐';
    if(item.kind==='qr'&&!doc.settings.showQr)return '숨김 · 출력 설정의 QR 표시 꺼짐';
    if(item.visibilityTag&&String(resolvedContext(doc,sampleMode)[item.visibilityTag]??'').trim()==='')return '숨김 · '+(tagLabels[item.visibilityTag]||item.visibilityTag)+' 값 없음';
    if(item.kind==='text'&&!substitute(item.text,doc,sampleMode).trim())return '숨김 · 표시 문구가 비어 있음';
    return '';
  }
  function visible(item,doc=model,sampleMode=sample) { return !hiddenReason(item,doc,sampleMode); }
  function position(node,item,doc=model,sampleMode=sample) {
    Object.assign(node.style,{left:item.x+'px',top:item.y+'px',width:item.w+'px',height:item.h+'px',fontSize:item.size+'px',fontWeight:item.bold?'700':'400',fontFamily:fonts[item.font],textAlign:item.align});
    node.hidden=!visible(item,doc,sampleMode);
    if(item.kind==='qr'&&node.dataset.modules)node.dataset.qrWarning=Math.min(item.w,item.h)/Number(node.dataset.modules)<3?'QR 크기가 작아요. 인쇄 판독을 확인하세요.':'';
  }
  function renderContent(node,item,doc=model,sampleMode=sample) {
    const content=document.createElement('span');content.className='receipt-content';node.append(content);
    if(item.kind==='text') content.textContent=substitute(item.text,doc,sampleMode);
    if(item.kind==='divider') {
      // 실제 출력처럼 가운데 글자(예: 주문자 정보)가 있으면 글자 양옆에만 선을 그린다.
      const label=substitute(item.text||'',doc,sampleMode).trim();
      if(label) {
        const line=()=>{const s=document.createElement('span');s.className='receipt-divider-line';s.style.borderTopStyle=item.lineStyle;s.style.borderTopWidth=item.lineThickness+'px';return s;};
        const text=document.createElement('span');text.className='receipt-divider-text';text.textContent=label;
        content.classList.add('receipt-divider-labeled');content.append(line(),text,line());
      } else {
        content.classList.add('receipt-divider');content.style.borderTopStyle=item.lineStyle;content.style.borderTopWidth=item.lineThickness+'px';
      }
    }
    if(item.kind==='image') {
      const img=document.createElement('img');img.src=item.src==='assets/receipt-logo.png'?'../'+item.src:item.src;img.alt='영수증 로고';img.draggable=false;img.style.objectFit=item.ratio?'contain':'fill';
      img.addEventListener('error',()=>{content.textContent='로고를 불러오지 못했어요. 이미지를 다시 선택하세요.';if(doc===model)say('로고 이미지 읽기 실패');else $('import-preview-warning').textContent='미리보기 로고를 읽지 못했어요. 다른 양식을 선택해주세요.';});content.append(img);
    }
    if(item.kind==='qr') {
      const payload=substitute(item.text,doc,sampleMode).trim();
      if(!payload){content.textContent='QR 내용이 비어 있어요';return;}
      try {
        const qr=qrcodegen.QrCode.encodeText(payload,qrcodegen.QrCode.Ecc.MEDIUM), n=qr.size+8;
        const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox',`0 0 ${n} ${n}`);svg.setAttribute('aria-label','가상 주문 QR');svg.setAttribute('role','img');svg.setAttribute('preserveAspectRatio',({left:'xMinYMid meet',center:'xMidYMid meet',right:'xMaxYMid meet'})[item.align]);svg.dataset.payload=payload;
        node.dataset.modules=n;node.dataset.qrModules=qr.size;
        const path=document.createElementNS(svg.namespaceURI,'path');let d='';
        for(let y=0;y<qr.size;y++)for(let x=0;x<qr.size;x++)if(qr.getModule(x,y)) d+=`M${x+4},${y+4}h1v1h-1z`;
        path.setAttribute('d',d);svg.append(path);content.append(svg);
        node.dataset.qrWarning=Math.min(item.w,item.h)/n<3?'QR 크기가 작아요. 인쇄 판독을 확인하세요.':'';
      } catch { content.textContent='QR을 만들지 못했어요. 내용을 줄여주세요.'; }
    }
    const handle=document.createElement('span');handle.className='receipt-resize';handle.setAttribute('aria-hidden','true');node.append(handle);
  }
  function controls() {
    paper.querySelectorAll('.receipt-element').forEach(b=>b.setAttribute('aria-pressed',String(Number(b.dataset.index)===selected)));
    const item=model.items[selected];
    const ids=['element-text','element-x','element-y','element-width','element-height','element-size','element-align','element-bold','element-font','element-visible','element-ratio','line-style','line-thickness','logo-file','delete-element','visibility-tag','qr-square','qr-box-size'];
    ids.forEach(id=>$(id).disabled=!item); $('undo-element').disabled=!undoStack.length; $('redo-element').disabled=!redoStack.length;
    if(item?.kind==='qr'&&makerFor!==item.id)fillQrMaker(item);
    for(const [id,show] of [['text-options',item?.kind==='text'||item?.kind==='qr'||item?.kind==='divider'],['font-options',item?.kind==='text'||item?.kind==='divider'],['image-options',item?.kind==='image'],['line-options',item?.kind==='divider'],['qr-options',item?.kind==='qr']]) $(id).hidden=!show;
    $('element-state').textContent=item?(hiddenReason(item)||'영수증에 표시 중'):'선택한 요소 없음';
    const area=model.height-model.settings.marginTop-model.settings.marginBottom;
    document.querySelectorAll('[data-receipt-align]').forEach(b=>{b.disabled=!item||['top','middle','bottom'].includes(b.dataset.receiptAlign)&&item.h>area;});
    $('align-note').textContent=item&&item.h>area?'요소가 여백 안보다 커서 상하 정렬 불가':'';
    if(!item)return;
    $('receipt-element').value=String(selected);
    for(const [id,k] of [['element-text','text'],['element-x','x'],['element-y','y'],['element-width','w'],['element-height','h'],['element-size','size'],['element-align','align'],['element-font','font'],['line-style','lineStyle'],['line-thickness','lineThickness']]) $(id).value=item[k];
    $('element-bold').value=String(item.bold);$('element-visible').checked=item.visible;$('element-ratio').checked=item.ratio;
    $('text-label').textContent=item.kind==='qr'?'QR 내용·변수':'표시 문구·변수';
    $('visibility-tag').value=item.visibilityTag;$('qr-square').checked=item.qrSquare;$('qr-box-size').value=item.boxSize??4;
    $('element-height').disabled=item.kind==='qr'&&item.qrSquare;$('size-help').textContent=item.kind==='qr'&&item.qrSquare?'정사각형 유지 중 · 너비로 조절':'';
    $('logo-name').textContent=item.kind==='image'?(item.fileName||'기존 Magical Play 로고'):'';
  }
  function drawSettings() {
    $('receipt-sample').value=sample;$('layout-name').value=model.name;$('paper-width').value=String(model.width);$('paper-height').value=model.height;
    const s=model.settings;
    for(const [id,k] of [['receipt-dpi','dpi'],['margin-top','marginTop'],['margin-bottom','marginBottom'],['event-title','eventTitle'],['qr-template','qrTemplate']]) $(id).value=s[k];
    for(const [id,k] of [['auto-print','autoPrint'],['product-receipt','productReceipt'],['show-logo','showLogo'],['show-qr','showQr']]) $(id).checked=s[k];
    $('paper-dimensions').textContent=`${model.width} mm · 편집 ${width()} × ${model.height} px · 출력 DPI ${s.dpi}`;
    paper.style.setProperty('--receipt-margin-top',s.marginTop+'px');paper.style.setProperty('--receipt-margin-bottom',s.marginBottom+'px');
  }
  function draw() {
    paper.style.width=width()+'px';paper.style.height=model.height+'px';paper.replaceChildren();$('receipt-element').replaceChildren();drawSettings();
    const names={image:'이미지',qr:'QR 코드',divider:'구분선'};
    model.items.forEach((item,index)=>{
      fit(item);const label=`${index+1}. ${item.kind==='divider'&&item.text?'구분선 · '+item.text.slice(0,18):names[item.kind]||item.text.slice(0,18)}${visible(item)?'':' · '+hiddenReason(item)}`;
      $('receipt-element').add(new Option(label,String(index)));
      const node=document.createElement('button');node.type='button';node.className='receipt-element';node.dataset.kind=item.kind;node.dataset.index=index;node.setAttribute('aria-label',label);node.setAttribute('aria-controls','element-text');
      renderContent(node,item);position(node,item);paper.append(node);
      node.addEventListener('click',()=>{selected=index;controls();});
      node.addEventListener('pointerdown',event=>{
        if(event.button!==0)return;
        // Commit the old selection before controls replace the focused field's value.
        const active=document.activeElement;
        if(active?.matches('input,textarea,select')&&active.closest('.receipt-editor'))active.blur();
        const item=model.items[index],current=paper.querySelector(`[data-index="${index}"]`);
        if(!item||!current)return;selected=index;
        drag={index,x:event.clientX,y:event.clientY,left:item.x,top:item.y,w:item.w,h:item.h,scale:paper.getBoundingClientRect().width/paper.offsetWidth,before:JSON.stringify(model),redo:redoStack.slice(),pushed:false,moved:false,resize:!!event.target.closest('.receipt-resize')};
        current.setPointerCapture(event.pointerId);current.focus({preventScroll:true});controls();
      });
      node.addEventListener('pointermove',event=>{
        if(!drag||drag.index!==index)return;
        const dx=(event.clientX-drag.x)/drag.scale,dy=(event.clientY-drag.y)/drag.scale;
        if(!drag.moved&&(dx||dy)){pushUndo(drag.before);drag.pushed=true;drag.moved=true;}
        if(drag.resize){item.w=drag.w;item.h=drag.h;resize(item,drag.w+dx,drag.h+dy);}
        else {item.x=drag.left+dx;item.y=drag.top+dy;}
        fit(item);snap(item,drag.resize,event.altKey);position(node,item);controls();warnings();
      });
      node.addEventListener('pointerup',()=>{clearSnapGuides();if(!drag)return;const moved=drag.moved;drag=null;if(moved){settleLayout(index);draw();changed('위치·크기 변경 · 저장 전');}});
      node.addEventListener('pointercancel',cancelDrag);
      node.addEventListener('keydown',event=>{
        const delta={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[event.key];if(!delta)return;
        // 연속 방향키 입력은 0.5초 안이면 되돌리기 한 단계로 묶는다.
        event.preventDefault();selected=index;const now=Date.now();if(now-lastNudge>NUDGE_GROUP_MS)remember();lastNudge=now;const step=event.shiftKey?10:1;
        if(event.altKey){resize(item,item.w+delta[0]*step,item.h+delta[1]*step,delta[1]?'h':'w');}else{item.x+=delta[0]*step;item.y+=delta[1]*step;}
        fit(item);position(node,item);controls();warnings();changed('배치 변경 · 저장 전');
      });
    });controls();
    requestAnimationFrame(()=>{updateZoom();warnings();});
  }
  $('receipt-element').addEventListener('change',()=>{selected=Number($('receipt-element').value);draw();document.querySelector('.receipt-inspector').scrollTop=0;revealSelected();});
  $('element-text').addEventListener('input',()=>{
    if(!model.items[selected])return;const draft=JSON.parse(JSON.stringify(model));draft.items[selected].text=$('element-text').value;
    if(stash(draft))say('문구 편집 중 · 저장 전 초안');
  });
  const fields=[['element-text','text'],['element-x','x'],['element-y','y'],['element-width','w'],['element-height','h'],['element-size','size'],['element-align','align'],['element-bold','bold'],['element-font','font'],['line-style','lineStyle'],['line-thickness','lineThickness']];
  fields.forEach(([id,k])=>$(id).addEventListener('change',()=>{
    const item=model.items[selected];if(!item)return;remember();const oldW=item.w,oldH=item.h;
    item[k]=k==='bold'?$(id).value==='true':['x','y','w','h','size','lineThickness'].includes(k)?Number($(id).value):$(id).value;
    if(k==='w'||k==='h'){const w=item.w,h=item.h;item.w=oldW;item.h=oldH;resize(item,w,h,k);}
    fit(item);draw();changed('요소 변경 · 저장 전');
  }));
  // QR 칸 크기: 실제 출력 렌더러와 같은 공식(모듈 수 + 여백 2칸) × 칸 크기로 QR 크기를 다시 정한다(기존 앱과 같음).
  $('qr-box-size').addEventListener('change',()=>{
    const item=model.items[selected];if(item?.kind!=='qr')return;
    const box=clamp(Math.round(Number($('qr-box-size').value)||4),1,64);
    const modules=Number(paper.querySelector(`[data-index="${selected}"]`)?.dataset.qrModules)||0;
    remember();item.boxSize=box;
    if(modules){item.w=(modules+2)*box;if(item.qrSquare)item.h=item.w;fit(item);}
    draw();changed('QR 칸 크기 변경 · 저장 전');
  });
  // 변수 버튼: 선택한 글자·QR·구분선의 커서 위치에 넣고, 고른 요소가 없으면 그 변수로 새 글자 요소를 만든다(기존 앱과 같음).
  document.querySelectorAll('#variable-buttons [data-variable]').forEach(button=>button.addEventListener('click',()=>{
    const variable=button.dataset.variable,field=$('element-text');
    if(!model.items[selected]||model.items[selected].kind==='image'){
      $('element-kind').value='text';$('add-element').click(); // 새 요소 추가가 되돌리기 한 단계를 남긴다
      model.items[selected].text=variable;draw();changed('변수 추가 · 저장 전');field.focus();return;
    }
    const start=field.selectionStart??field.value.length,end=field.selectionEnd??start;
    const text=field.value.slice(0,start)+variable+field.value.slice(end);
    remember();model.items[selected].text=text;draw();changed('변수 추가 · 저장 전');
    field.focus();field.setSelectionRange(start+variable.length,start+variable.length);
  }));
  // 끌기를 마치면 여백 안으로 넣고, 가로로 겹치는 아래 요소들을 밀어 내려 겹침을 없앤다(기존 앱의 겹침 해소와 같음).
  function settleLayout(movedIndex) {
    const top=model.settings.marginTop,bottom=model.height-model.settings.marginBottom;
    const moved=model.items[movedIndex];
    if(moved){moved.y=Math.max(top,Math.min(moved.y,bottom-moved.h));fit(moved);}
    const order=model.items.map((item,index)=>index).filter(index=>model.items[index].visible).sort((a,b)=>model.items[a].y-model.items[b].y||model.items[a].x-model.items[b].x);
    for(const [pos,index] of order.entries()){
      const cur=model.items[index];
      for(const prevIndex of order.slice(0,pos)){
        const prev=model.items[prevIndex];
        const overlapsX=prev.x<cur.x+cur.w&&cur.x<prev.x+prev.w;
        if(overlapsX&&cur.y<prev.y+prev.h)cur.y=prev.y+prev.h;
      }
      fit(cur);
    }
  }
  for(const [id,k] of [['element-visible','visible'],['element-ratio','ratio'],['qr-square','qrSquare']]) $(id).addEventListener('change',()=>{if(!model.items[selected])return;remember();model.items[selected][k]=$(id).checked;draw();changed('요소 설정 변경 · 저장 전');});
  for(const [id,k] of [['receipt-dpi','dpi'],['margin-top','marginTop'],['margin-bottom','marginBottom'],['event-title','eventTitle'],['qr-template','qrTemplate'],['show-logo','showLogo'],['show-qr','showQr']]) $(id).addEventListener('change',()=>{
    remember();model.settings[k]=$(id).type==='checkbox'?$(id).checked:['dpi','marginTop','marginBottom'].includes(k)?Number($(id).value):$(id).value;
    model=normalize(model);draw();changed('출력 설정 변경 · 저장 전');
  });
  // 용지 폭을 바꾸면 요소의 가로 위치·너비를 비율대로 옮긴다(기존 앱과 같음, 찌그러짐 방지).
  $('paper-width').addEventListener('change',()=>{
    remember();const before=width();model.width=Number($('paper-width').value);const ratio=width()/before;
    if(ratio!==1)for(const item of model.items){
      item.x=Math.round(item.x*ratio);item.w=Math.max(10,Math.round(item.w*ratio));
      if(item.kind==='image'&&item.ratio)item.h=Math.max(1,Math.round(item.h*ratio));
      if(item.kind==='qr'&&item.qrSquare)item.h=item.w;
      fit(item);
    }
    draw();changed('용지 폭 변경 · 저장 전');
  });
  $('paper-height').addEventListener('change',()=>{remember();model.height=clamp($('paper-height').value,120,2400);draw();changed('용지 높이 변경 · 저장 전');});
  $('add-element').addEventListener('click',()=>{
    if(model.items.length>=MAX_ITEMS){say(`양식에는 최대 ${MAX_ITEMS}개 요소까지 배치할 수 있어요.`);return;}
    remember();const kind=$('element-kind').value,graphic=['image','qr'].includes(kind),w=graphic?160:width()-48,h=graphic?160:60;
    const y=Math.min(2400-h,Math.max(24,...model.items.map(i=>i.y+i.h+16)));
    model.height=Math.max(model.height,Math.min(2400,y+h+24));
    model.items.push({id:`preview_${Date.now()}_${model.items.length}`,visibilityTag:'',qrSquare:true,kind,text:kind==='qr'?'{{qr_payload}}':kind==='divider'?'':'새 문구',x:graphic?(width()-w)/2:24,y,w,h,size:20,bold:false,align:'left',font:'malgun',visible:true,ratio:true,lineStyle:'solid',lineThickness:1,...(kind==='image'?{src:'assets/receipt-logo.png'}:{})});
    if(kind==='image')model.settings.showLogo=true;if(kind==='qr')model.settings.showQr=true;
    selected=model.items.length-1;draw();document.querySelector('.receipt-inspector').scrollTop=0;revealSelected();changed('요소 추가 · 저장 전');
  });
  $('logo-file').addEventListener('change',async()=>{
    const file=$('logo-file').files[0],item=model.items[selected],run=++uploadRequest;$('logo-file').value='';
    if(!file||item?.kind!=='image')return;
    if(!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>2*1024*1024){say('PNG·JPEG·WebP 2MB 이하 파일을 선택해주세요.');return;}
    let bitmap;
    try {
      bitmap=await createImageBitmap(file);
      if(bitmap.width*bitmap.height>12000000)throw Error('이미지 해상도가 너무 커요. 1200만 화소 이하로 줄여주세요.');
      const scale=Math.min(1,512/Math.max(bitmap.width,bitmap.height)),canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));canvas.getContext('2d').drawImage(bitmap,0,0,canvas.width,canvas.height);
      const src=canvas.toDataURL('image/png');if(src.length>MAX_IMAGE_DATA)throw Error('이미지가 커서 보관하기 어려워요. 단순한 로고로 줄여주세요.');
      if(run!==uploadRequest||!model.items.includes(item))return;
      remember();item.assetPath='';item.src=src;item.fileName=file.name.slice(0,100);if(item.ratio)item.h=item.w*bitmap.height/bitmap.width;
      fit(item);draw();changed('로고·이미지 교체 · 브라우저에서만 보관, 외부 업로드 없음');
    } catch(error) { if(run===uploadRequest)say(/[가-힣]/.test(error.message)?error.message:'이미지를 읽지 못했어요. 다른 파일을 선택해주세요.'); }
    finally { bitmap?.close(); }
  });
  function deleteSelected() {
    if(!model.items[selected]||drag)return false;remember();model.items.splice(selected,1);selected=Math.max(0,selected-1);draw();changed('요소 삭제 · 되돌리기로 복원 가능');return true;
  }
  $('delete-element').addEventListener('click',deleteSelected);
  $('undo-element').addEventListener('click',undo);
  $('redo-element').addEventListener('click',redo);
  // 단축키는 용지(캔버스)에 포커스가 있을 때만 처리해 입력 칸 편집과 겹치지 않게 한다.
  paper.addEventListener('keydown',event=>{
    if(drag)return;
    const key=event.key.toLowerCase(),command=event.ctrlKey||event.metaKey;
    const isUndo=command&&key==='z'&&!event.shiftKey, isRedo=command&&(key==='y'||key==='z'&&event.shiftKey);
    if(isUndo||isRedo){event.preventDefault();(isUndo?undo:redo)();focusSelection();return;}
    if(event.key==='Delete'&&deleteSelected()){event.preventDefault();focusSelection();return;}
    if(event.key==='Escape'&&model.items[selected]){event.preventDefault();event.stopPropagation();selected=-1;draw();paper.focus({preventScroll:true});say('');}
  });
  function focusSelection() { (paper.querySelector(`[data-index="${selected}"]`)||paper).focus({preventScroll:true}); }
  // QR 내용 만들기: 실제 앱 QR 생성기의 URL·Wi-Fi·안내문 유형
  let makerFor='';
  const wifiEscape=value=>value.replace(/([\\;,:"])/g,'\\$1');
  const wifiUnescape=value=>value.replace(/\\(.)/g,'$1');
  function showQrType() {
    document.querySelectorAll('[data-qr-type]').forEach(group=>group.hidden=group.dataset.qrType!==$('qr-type').value);
    $('qr-password').disabled=$('qr-security').value==='nopass';$('qr-maker-error').textContent='';
  }
  function fillQrMaker(item) {
    makerFor=item.id;const text=item.text;
    for(const id of ['qr-url','qr-ssid','qr-password','qr-text'])$(id).value='';
    if(/^WIFI:/i.test(text)) {
      const field=name=>wifiUnescape((text.match(new RegExp(`[:;]${name}:((?:\\\\.|[^;])*)`))||[])[1]||'');
      $('qr-type').value='wifi';$('qr-ssid').value=field('S');$('qr-password').value=field('P');
      $('qr-security').value=['WPA','WEP','nopass'].includes(field('T'))?field('T'):'WPA';
    } else if(/^https?:\/\//i.test(text)){$('qr-type').value='url';$('qr-url').value=text;}
    else if(text&&!text.includes('{{')){$('qr-type').value='text';$('qr-text').value=text;}
    else $('qr-type').value='url';
    showQrType();
  }
  function qrPayload() {
    const type=$('qr-type').value;
    if(type==='url') {
      const value=$('qr-url').value.trim();let url;
      try{url=new URL(value);}catch{throw Error('http:// 또는 https://로 시작하는 주소를 입력하세요.');}
      if(!['http:','https:'].includes(url.protocol))throw Error('http:// 또는 https://로 시작하는 주소를 입력하세요.');
      return value;
    }
    if(type==='text') { const value=$('qr-text').value.trim();if(!value)throw Error('QR에 넣을 안내문을 입력하세요.');return value; }
    const ssid=$('qr-ssid').value,security=$('qr-security').value,password=$('qr-password').value;
    if(!ssid.trim())throw Error('Wi-Fi 이름(SSID)을 입력하세요.');
    if(security==='WPA'&&(password.length<8||password.length>63))throw Error('WPA 비밀번호는 8~63자로 입력하세요.');
    if(security==='WEP'&&![5,10,13,26].includes(password.length))throw Error('WEP 비밀번호는 5·13자 또는 10·26자리 16진수로 입력하세요.');
    return `WIFI:T:${security};S:${wifiEscape(ssid)};${security==='nopass'?'':`P:${wifiEscape(password)};`};`;
  }
  $('qr-type').addEventListener('change',showQrType);
  $('qr-security').addEventListener('change',showQrType);
  $('qr-maker').addEventListener('input',()=>{$('qr-maker-error').textContent='';});
  $('qr-apply').addEventListener('click',()=>{
    const item=model.items[selected];if(item?.kind!=='qr'||drag)return;
    let payload;
    try{payload=qrPayload();if(payload.length>512)throw Error('QR 내용이 너무 길어요. 512자 이하로 줄여주세요.');}
    catch(error){$('qr-maker-error').textContent=error.message;return;}
    if(payload===item.text){say('선택한 QR에 이미 같은 내용이 들어 있어요.');return;}
    remember();item.text=payload;makerFor=item.id;draw();
    const kinds={url:'URL',wifi:'Wi-Fi',text:'안내문'};changed(`${kinds[$('qr-type').value]} QR 적용 · 저장 전 · 되돌리기 가능`);
  });
  showQrType();
  // 상품 영수증 추가 출력은 자동 출력처럼 바로 저장한다(기존 앱과 같음).
  $('product-receipt').addEventListener('change',()=>{
    const enabled=$('product-receipt').checked;
    backend.saveSettings({print_product_receipt:enabled})
      .then(()=>{model.settings.productReceipt=enabled;say('');})
      .catch(error=>{$('product-receipt').checked=model.settings.productReceipt;say(error.message);});
  });
  $('auto-print').addEventListener('change',()=>{
    const enabled=$('auto-print').checked;
    backend.saveSettings({qr_scan_auto_print_enabled:enabled})
      .then(()=>{model.settings.autoPrint=enabled;say('');})
      .catch(error=>{$('auto-print').checked=model.settings.autoPrint;say(error.message);});
  });
  $('visibility-tag').addEventListener('change',()=>{if(!model.items[selected])return;remember();model.items[selected].visibilityTag=$('visibility-tag').value;draw();changed('조건부 표시 변경 · 저장 전');});
  $('receipt-sample').addEventListener('change',()=>{sample=$('receipt-sample').value;draw();say('');});
  $('layout-name').addEventListener('change',()=>{remember();model.name=$('layout-name').value.slice(0,100);changed('양식 이름 변경 · 저장 전');});
  const importDialog=$('import-preview-dialog'), previewPaper=$('import-preview-paper');
  let importCandidate=null;
  function closeImport(message) {
    importCandidate=null;importDialog.close();previewPaper.replaceChildren();
    const menu=$('open-import').closest('details');
    (menu.open?$('open-import'):menu.querySelector('summary')).focus({preventScroll:true});
    if(message)say(message);
  }
  function previewZoom() {
    if(!importCandidate||!importDialog.open)return;
    const doc=importCandidate.doc,stage=previewPaper.parentElement,w=doc.width===58?384:576;
    previewPaper.style.zoom=$('import-preview-zoom').value==='1'?1:Math.max(.01,Math.min(1,(stage.clientWidth-48)/(w+2),(stage.clientHeight-48)/(doc.height+2)));
  }
  function showImport(next,file,revision) {
    importCandidate={doc:next,revision};previewPaper.replaceChildren();
    const w=next.width===58?384:576,issues=new Set();let shown=0;
    Object.assign(previewPaper.style,{width:w+'px',height:next.height+'px'});
    previewPaper.style.setProperty('--receipt-margin-top',next.settings.marginTop+'px');previewPaper.style.setProperty('--receipt-margin-bottom',next.settings.marginBottom+'px');
    for(const item of next.items) {
      const node=document.createElement('div');node.className='receipt-element';node.dataset.kind=item.kind;
      renderContent(node,item,next,sample);position(node,item,next,sample);previewPaper.append(node);
      if(node.hidden)continue;shown++;
      if(item.y<next.settings.marginTop||item.y+item.h>next.height-next.settings.marginBottom)issues.add('여백에 걸친 요소가 있어요.');
      if(node.dataset.qrWarning)issues.add(node.dataset.qrWarning);
    }
    $('import-preview-file').textContent=file;
    $('import-preview-meta').textContent=`${next.name} · ${next.width} mm · ${w} × ${next.height} px · 요소 ${next.items.length}개 / 표시 ${shown}개`;
    $('import-preview-warning').textContent=[`가상 주문: ${$('receipt-sample').selectedOptions[0].textContent}`,shown?'':'현재 조건에서 표시되는 요소가 없어요.',...issues].filter(Boolean).join(' · ');
    $('import-preview-zoom').value='fit';
    document.querySelectorAll('.receipt-menu').forEach(m=>m.open=false);
    importDialog.showModal();$('cancel-import').focus({preventScroll:true});requestAnimationFrame(previewZoom);
    say('');
  }
  $('import-preview-zoom').addEventListener('change',previewZoom);
  new ResizeObserver(previewZoom).observe(previewPaper.parentElement);
  importDialog.addEventListener('keydown',event=>{
    if(event.key!=='Tab')return;
    const nodes=[...importDialog.querySelectorAll('button:not(:disabled),select:not(:disabled),[tabindex="0"]')].filter(n=>n.getClientRects().length);
    const first=nodes[0],last=nodes.at(-1);
    if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus();}
    else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus();}
  });
  $('cancel-import').addEventListener('click',()=>closeImport(''));
  importDialog.addEventListener('cancel',event=>{event.preventDefault();closeImport('');});
  $('apply-import').addEventListener('click',()=>{
    if(!importCandidate)return;
    if(importCandidate.revision!==editRevision||drag){closeImport('미리보기 중 편집이 바뀌어 적용하지 않았어요. 파일을 다시 선택해주세요.');return;}
    const next=importCandidate.doc;applyShared(next.settings);remember();model=next;selected=0;
    closeImport();draw();changed('');$('receipt-element').focus({preventScroll:true});
  });
  $('import-layout').addEventListener('change',async()=>{
    const file=$('import-layout').files[0],run=++importRequest,revision=editRevision;$('import-layout').value='';if(!file)return;
    if(importDialog.open)closeImport();
    if(file.size>5*1024*1024){say('양식은 5MB 이하 JSON 파일을 선택해주세요. 현재 배치는 유지됩니다.');return;}
    say('양식 확인 중');
    try {
      const raw=JSON.parse((await file.text()).replace(/^\uFEFF/,''));
      const next=normalize(await ReceiptFormat.read(raw,model.settings));
      if(run!==importRequest)return;
      if(revision!==editRevision||drag){say('읽는 동안 편집이 바뀌어 가져오기를 적용하지 않았어요. 파일을 다시 선택해주세요.');return;}
      showImport(next,file.name,revision);
    } catch(error) { if(run===importRequest)say((/[가-힣]/.test(error.message)?error.message:'양식 JSON을 읽지 못했어요.')+' 현재 배치는 유지됩니다.'); }
  });
  document.querySelectorAll('[data-receipt-align]').forEach(button=>button.addEventListener('click',()=>{
    const item=model.items[selected];if(!item||drag)return;
    const action=button.dataset.receiptAlign,top=model.settings.marginTop,bottom=model.height-model.settings.marginBottom;
    if(['top','middle','bottom'].includes(action)&&item.h>bottom-top){say('여백 안보다 큰 요소는 상하 정렬할 수 없어요.');return;}
    let x=item.x,y=item.y;
    if(action==='left')x=0;if(action==='center')x=(width()-item.w)/2;if(action==='right')x=width()-item.w;
    if(action==='top')y=top;if(action==='middle')y=top+(bottom-top-item.h)/2;if(action==='bottom')y=bottom-item.h;
    if(x===item.x&&y===item.y){say('이미 선택한 기준에 정렬되어 있어요.');return;}
    remember();item.x=x;item.y=y;draw();revealSelected();changed(button.textContent+' 정렬 · 저장 전');
  }));
  $('export-layout').addEventListener('click',async()=>{
    const snapshot=normalize(JSON.parse(JSON.stringify(model)));$('export-layout').disabled=true;
    try {
      const doc=await ReceiptFormat.write(snapshot);
      const blob=new Blob([JSON.stringify(doc,null,2)],{type:'application/json'});
      if(blob.size>5*1024*1024)throw Error('내보낼 양식이 5MB를 넘어요. 로고를 줄여주세요.');
      const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=(snapshot.name.replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').slice(0,80)||'D-영수증')+'.json';a.click();
      setTimeout(()=>URL.revokeObjectURL(url),1000);say('양식을 내보냈어요.');
    } catch(error) { say((/[가-힣]/.test(error.message)?error.message:'양식을 내보내지 못했어요. 로컬 HTTP 미리보기에서 다시 시도해주세요.')+' 현재 배치는 유지됩니다.'); }
    finally { $('export-layout').disabled=false; }
  });
  // 다른 이름으로 보관·불러오기: 실제 앱의 템플릿 다른이름으로 저장/불러오기에 대응
  let libraryItems=[];
  async function drawLibrary(pick) {
    const select=$('library-list');select.replaceChildren();
    try { libraryItems=await backend.library.list(); }
    catch(error) { libraryItems=null;$('library-note').textContent=error.message; }
    if(libraryItems===null){select.add(new Option('보관 목록을 읽지 못했어요',''));}
    else if(!libraryItems.length){select.add(new Option('보관한 양식 없음',''));}
    else libraryItems.forEach(e=>select.add(new Option(`${e.name} · ${new Date(e.saved_at*1000).toLocaleString('ko-KR',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})}`,e.name)));
    if(pick&&libraryItems?.some(e=>e.name===pick))select.value=pick;
    const empty=!libraryItems?.length;select.disabled=empty;$('library-open').disabled=empty;$('library-remove').disabled=empty;
  }
  $('open-import').closest('details').addEventListener('toggle',event=>{if(event.target.open){if(!$('library-name').value)$('library-name').value=(model.name+' 사본').slice(0,100);drawLibrary();}});
  $('library-save').addEventListener('click',async()=>{
    const name=$('library-name').value.trim().slice(0,100);
    if(!name){$('library-note').textContent='보관할 이름을 입력하세요.';$('library-name').focus();return;}
    if(libraryItems?.some(e=>e.name===name)&&!await backend.confirm({title:'보관 양식 덮어쓰기',detail:`'${name}' 보관 양식을 현재 배치로 바꿔요. 이전 보관본은 되돌릴 수 없어요.`,confirmLabel:'덮어쓰기',danger:true})){$('library-note').textContent='';return;}
    const doc=normalize(JSON.parse(JSON.stringify(model)));doc.name=name;
    try { await backend.library.save(name,doc);await drawLibrary(name);$('library-note').textContent=`'${name}'(으)로 보관했어요. 현재 작업과 저장 상태는 그대로예요.`; }
    catch(error) { $('library-note').textContent=error.message; }
  });
  $('library-open').addEventListener('click',async()=>{
    const name=$('library-list').value;if(!name)return;
    if(drag){say('끌기 편집을 마친 뒤 불러오세요.');return;}
    try{showImport(normalize(await backend.library.open(name)),'보관한 양식 · '+name,editRevision);}
    catch(error){$('library-note').textContent=error.message;}
  });
  $('library-remove').addEventListener('click',async()=>{
    const name=$('library-list').value;if(!name)return;
    if(!await backend.confirm({title:'보관 양식 삭제',detail:`'${name}' 보관 양식을 삭제해요. 되돌릴 수 없어요.`,confirmLabel:'삭제',danger:true}))return;
    try { await backend.library.remove(name);await drawLibrary();$('library-note').textContent=`'${name}' 보관 양식을 삭제했어요.`; }
    catch(error) { $('library-note').textContent=error.message; }
  });
  $('save-receipt').addEventListener('click',async()=>{
    const snapshot=normalize(JSON.parse(JSON.stringify(model))),revision=editRevision;$('save-receipt').disabled=true;
    try {
      await backend.save(snapshot);
      if(revision===editRevision){dirty=false;try{sessionStorage.removeItem(draftKey);}catch{}}
      hasSaved=true;updateSaveState();say('저장했어요.');
    } catch(error) { say(error.message+' 현재 배치는 유지됩니다.'); }
    finally { $('save-receipt').disabled=false; }
  });
  function updateZoom() {
    const stage=paper.closest('.receipt-stage'), mode=$('receipt-zoom').value;
    const zoom=mode==='fit'?Math.max(.01,Math.min(1,(stage.clientWidth-48)/(width()+2),(stage.clientHeight-48)/(model.height+2))):Number(mode);
    paper.style.zoom=zoom;
    $('zoom-readout').textContent=`보기 ${Math.round(zoom*1000)/10}%${mode==='fit'?' (맞춤)':''}`;
  }
  $('receipt-snap').addEventListener('change',clearSnapGuides);
  $('receipt-zoom').addEventListener('change',()=>{updateZoom();revealSelected();});
  const zoomObserver=new ResizeObserver(updateZoom);zoomObserver.observe(paper.closest('.receipt-stage'));signal.addEventListener('abort',()=>zoomObserver.disconnect());
  $('open-import').addEventListener('click',()=>$('import-layout').click());
  const menus=[...document.querySelectorAll('.receipt-menu')];
  for(const menu of menus) menu.addEventListener('toggle',()=>{if(menu.open)menus.filter(m=>m!==menu).forEach(m=>m.open=false);});
  document.addEventListener('pointerdown',event=>menus.forEach(m=>{if(!m.contains(event.target))m.open=false;}),{signal});
  document.addEventListener('keydown',event=>{if(importDialog.open)return;if(event.key==='Escape'&&cancelDrag()){event.preventDefault();event.stopPropagation();return;}if(event.key==='Escape')menus.filter(m=>m.open).forEach(m=>{m.open=false;m.querySelector('summary').focus();});},{signal});
  const testDialog=$('receipt-test-dialog'),testFrame=$('receipt-test-frame');
  let testRun=0;
  function fitTestPreview(){
    if(!testDialog.open)return;const clone=testFrame.contentDocument?.querySelector('#receipt-paper');if(!clone)return;
    const zoom=$('receipt-test-zoom').value==='fit'?Math.min(1,(testFrame.clientWidth-32)/clone.offsetWidth,(testFrame.clientHeight-32)/clone.offsetHeight):1;
    clone.style.zoom=Math.max(.01,zoom);$('receipt-test-scale').textContent=`보기 ${Math.round(zoom*1000)/10}%`;
  }
  $('receipt-test-zoom').addEventListener('change',fitTestPreview);
  const testObserver=new ResizeObserver(fitTestPreview);testObserver.observe(testFrame);signal.addEventListener('abort',()=>testObserver.disconnect());
  function closeReceiptTest(){++testRun;$('receipt-test-render-image').hidden=true;testDialog.close();testFrame.srcdoc='';$('receipt-test-open').focus({preventScroll:true});}
  $('receipt-test-open').addEventListener('click',()=>{
    const active=document.activeElement;if(active?.matches('input,textarea,select')&&active.closest('.receipt-editor'))active.blur();
    if(drag){say('끌기 편집을 마친 뒤 영수증 테스트를 열어주세요.');return;}
    const run=++testRun,clone=paper.cloneNode(true);clone.style.zoom='1';clone.setAttribute('aria-label','영수증 테스트 출력 내용');
    clone.querySelectorAll('.receipt-resize,.receipt-snap-guide').forEach(n=>n.remove());
    [...clone.children].filter(n=>!n.classList.contains('receipt-element')).forEach(n=>n.remove());
    clone.querySelectorAll('.receipt-element').forEach(node=>{
      const item=document.createElement('div');item.className='receipt-element';item.style.cssText=node.style.cssText;item.dataset.kind=node.dataset.kind;item.hidden=node.hidden;
      item.append(...node.childNodes);node.replaceWith(item);
    });
    const physicalHeight=Math.round(model.height/width()*model.width*100)/100,scale=model.width/25.4*96/width();
    const css=new URL('styles/receipt-editor.css',location.href).href;
    $('receipt-test-meta').textContent=`현재 ${dirty?'저장 전 초안':'배치'} · ${model.width}mm · 조건: ${$('receipt-sample').selectedOptions[0].textContent}`;
    $('receipt-test-note').textContent=$('layout-warning').textContent||'';
    $('receipt-test-print').disabled=true;
    testFrame.onload=async()=>{
      if(!testDialog.open||run!==testRun||!testFrame.contentDocument?.querySelector('#receipt-paper'))return;
      testFrame.contentDocument.addEventListener('keydown',event=>{if(event.key==='Escape'){event.preventDefault();closeReceiptTest();}});
      await testFrame.contentDocument.fonts.ready;
      if(testDialog.open&&run===testRun){fitTestPreview();$('receipt-test-print').disabled=false;}
    };
    $('receipt-test-zoom').value='fit';testDialog.showModal();$('receipt-test-title').focus({preventScroll:true});testDialog.scrollTop=0;
    testFrame.srcdoc='<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>D 영수증 테스트</title><link rel="stylesheet" href="'+css+'"><style>body{margin:16px;background:var(--receipt-paper-white);color:var(--receipt-print-ink);font-family:"Malgun Gothic",sans-serif}#receipt-paper{border:0;box-shadow:none;color:var(--receipt-print-ink);background:var(--receipt-paper-white)}#receipt-paper::before,#receipt-paper::after{display:none}.receipt-element{cursor:default;border-color:transparent;outline:none;pointer-events:none}@page{size:'+model.width+'mm '+physicalHeight+'mm;margin:0}@media print{body{margin:0}#receipt-paper{margin:0;zoom:'+scale+'!important}}</style></head><body>'+clone.outerHTML+'</body></html>';
  });
  $('receipt-test-close').addEventListener('click',closeReceiptTest);
  testDialog.addEventListener('cancel',event=>{event.preventDefault();closeReceiptTest();});
  // 실제 출력 모양: 파이썬 렌더러가 그린 이미지(편집기 HTML과 줄바꿈·글자 폭이 다를 수 있음)
  $('receipt-test-render').addEventListener('click',async()=>{
    const button=$('receipt-test-render'),image=$('receipt-test-render-image');button.disabled=true;
    try{
      const [first]=await backend.render(normalize(JSON.parse(JSON.stringify(model))));
      image.src=`data:image/png;base64,${first.png_base64}`;image.hidden=false;$('receipt-test-note').textContent='';
    }catch(error){image.hidden=true;$('receipt-test-note').textContent=error.message;}
    finally{button.disabled=false;}
  });
  // 실제 프린터 출력: 저장된 양식·출력 설정을 쓰므로 저장 전 변경이 있으면 먼저 저장한다(기존 앱과 같음).
  $('receipt-test-printer').addEventListener('click',async()=>{
    const button=$('receipt-test-printer');
    if(dirty&&!await backend.confirm({title:'저장 후 프린터 출력',detail:'저장 전 변경이 있어요. 저장한 뒤 그 양식으로 출력해요.',confirmLabel:'저장 후 출력'}))return;
    button.disabled=true;
    try{
      if(dirty){
        const snapshot=normalize(JSON.parse(JSON.stringify(model))),revision=editRevision;
        await backend.save(snapshot);
        if(revision===editRevision){dirty=false;try{sessionStorage.removeItem(draftKey);}catch{}}
        hasSaved=true;updateSaveState();
      }
      await backend.testPrint();
      $('receipt-test-note').textContent='';
    }catch(error){$('receipt-test-note').textContent=error.message;}
    finally{button.disabled=false;}
  });
  $('receipt-test-print').addEventListener('click',()=>{
    try{testFrame.contentWindow.focus();testFrame.contentWindow.print();$('receipt-test-print').focus({preventScroll:true});$('receipt-test-note').textContent='';}
    catch{ $('receipt-test-note').textContent='출력 창을 열지 못했어요. 미리보기를 닫고 다시 시도하세요.'; }
  });
  updateSaveState();draw();
})();
