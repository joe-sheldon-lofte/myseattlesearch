// A board instance owns only the current account's transient UI state.
(() => {
'use strict';
const icons={files:'M2 6h8l2 3h10v11H2z',pin:'M14 3l7 7-3 1-4 4-1 5-9-9 5-1 4-4zM9 15l-6 6',chat:'M4 4h16v13H9l-5 4zM8 9h8M8 13h5',home:'M2 11l10-8 10 8M5 10v11h14V10M10 21v-7h4v7',data:'M3 20h18M5 16v-4m6 4V4m6 12V8'}
const metricIcons={
  'Commute time':'M3 16V10L6 4H18L21 10V16H3ZM3 10H21M6 13H8M16 13H18M5 16V20M19 16V20',
  'Weather':'M5 18a4 4 0 1 1 1-8 6 6 0 0 1 12 1 3.5 3.5 0 1 1 0 7Z',
  'Air quality':'M2 8H13a3 3 0 1 0-3-3M3 12H19a2 2 0 1 0-2-2M5 16H14a3 3 0 1 1-3 3',
  'Getting around':'M12 22S4 14 4 9a8 8 0 1 1 16 0c0 5-8 13-8 13ZM15 9a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  'Population':'M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21a8 6 0 0 1 16 0'
};
const icon=k=>'<svg class="icon" aria-hidden="true" viewBox="0 0 24 24"><path d="'+(metricIcons[k]||icons[k])+'"/></svg>'

function element(tag, text, cls) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}

function button(text, action, cls = 'secondary') {
  const node = element('button', text, cls);
  node.type = 'button';
  node.onclick = action;
  return node;
}

// Only references are saved. Values belong to this signed-in board instance.
async function formatMetric(c,d) {
  const valid=v=>v!=null && String(v).trim()!=='' && Number.isFinite(Number(v));
  const num=(v,unit='',prefix='')=>valid(v)?prefix+Number(v).toLocaleString('en-US',{maximumFractionDigits:1})+unit:null;
  const cash=v=>valid(v)?Number(v).toLocaleString('en-US',{style:'currency',currency:'USD',
    minimumFractionDigits:Number.isInteger(Number(v))?0:2,maximumFractionDigits:2}):null;
  const date=v=>v && Number.isFinite(Date.parse(v)) ? new Date(v).toLocaleDateString('en-US',
    {month:'short',day:'numeric',year:'numeric',timeZone:'UTC'}):'';
  const updated=d.updated && Number.isFinite(Date.parse(d.updated)) ? new Date(d.updated).toLocaleString('en-US',
    {timeZone:'America/Los_Angeles',month:'short',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit'})+' PT':'';
  function result(value,facts,source,scale){
    if (!value) throw Error('Missing value');
    return {value,facts:facts.filter(pair=>pair[1]),source,scale};
  }
  if(c.hub){
    const hour=Number(new Date().toLocaleString('en-US',{timeZone:'America/Los_Angeles',hour:'2-digit',hourCycle:'h23'}));
    const back=hour>=14 && hour<20;
    const prefix=back?'return_':'';
    let live;
    if((back || (hour>=6 && hour<11)) && valid(d.lat) && valid(d.lon)){
      try{
        const url='https://livedata.myseattlesearch.com/api/transit/commute?'+new URLSearchParams({lat:d.lat,lon:d.lon});
        const response=await fetch(url,{credentials:'omit',signal:AbortSignal.timeout(5000)});
        const payload=await response.json();
        if(payload.window===(back?'evening':'morning'))live=payload.hubs?.[d.hub];
      }catch{}
    }
    const drive=num(live?.[prefix+'drive_live_min'],' min');
    const transit=num(live?.[prefix+'transit_live_min'],' min');
    const base=num(d[prefix+'drive'],' min');
    return result(drive||base,[[transit?'Transit':'Off-peak transit',transit||num(d[prefix+'transit'],' min')],
      drive?['Off-peak drive',base]:[back?'Outbound drive':'Return drive',num(d[back?'drive':'return_drive'],' min')]],
      (back?'Drive home':'Drive to work')+' · '+(drive?'Live estimate':'Off-peak baseline'));
  }
  switch(c.name){
    case 'Weather':return result(num(d.temp,'°F'),[['Humidity',num(d.humidity,'%')],['Wind',num(d.wind,' mph')]],updated);
    case 'Air quality':return result(num(d.aqi,' AQI'),[['Conditions',d.quality],['PM2.5',num(d.pm,' µg/m³')]],updated,300);
    case 'Getting around':return result(num(d.walk,' / 100'),[['Transit',num(d.transit)],['Bike',num(d.bike)]],['Walk Score',d.description].filter(Boolean).join(' · '),100);
    case 'Transit activity':return result(num(d.vehicles,' vehicles'),[['Buses',num(d.buses)],['Total seats',num(d.seats)]],updated);
    case 'Household income':return result(cash(d.income),[['Median age',num(d.age)],['Owner occupied',num(d.owners,'%')]],'Median household · '+date(d.updated));
    case 'Population':return result(num(d.population),[['Median age',num(d.age)],['Owner occupied',num(d.owners,'%')]],date(d.updated));
    default:{
      const values={'Median sale price':cash(d.median_sale_price),'Days on market':num(d.median_dom,' days'),
        'Homes sold':num(d.homes_sold),'Price per square foot':cash(d.price_per_sqft)};
      const facts=Object.entries(values).filter(([name])=>name!==c.name).slice(0,2);
      return result(values[c.name],facts,'Redfin · '+[date(d.period_begin),date(d.period_end)].filter(Boolean).join(' – '));
    }
  }
}

window.mountPortalBoard = function(container, { cards, catalog, loadMetric, layout, saveLayout, liveChat = false, demo = false, onView, onSummary }) {
  const host = element('div');
  container.replaceChildren(host);
  const root = host.attachShadow({mode:'open'});
  const style = document.getElementById('board-style');
  if (style) root.append(style.content.cloneNode(true));
  else {
    const link = element('link');
    link.rel = 'stylesheet';
    link.href = '/css/components/portal-board.css';
    root.append(link);
  }
  const board = element('div');
  root.append(board);
  board.innerHTML = `
    <section id="overview">
      <div class="line"><h2>Home</h2><div class="tools">
        <button type="button" class="secondary" id="edit">Arrange</button>
        <button type="button" class="secondary" id="reset" hidden>Restore defaults</button>
        <button type="button" class="secondary" id="filter">Show chats only</button>
        <button type="button" class="send" id="add">+ Add data</button>
      </div></div>
      <small id="save-status" role="status"></small><div class="grid" id="cards"></div>
    </section>
    <section class="property" id="property" hidden></section>
    <dialog aria-labelledby="title"><div class="row"><h2 id="title"></h2>
      <button type="button" class="secondary" id="close">Close</button>
    </div><div id="content"></div></dialog>`;
  const $ = id => root.getElementById(id);
  const modal = root.querySelector('dialog');
  const content = $('content');
  const grid = $('cards');
  const pins = new Set(cards.filter(c => c.type === 'chat' && c.pinned).map(c => c.groupId));
  const homes = new Map();
  const routes = new Map();
  let onlyChats = false;
  let lastHome;
  const key = card => JSON.stringify([card.groupId, card.parcel]);
  for (const c of cards) {
    if (c.type === 'home' && c.groupId && c.parcel) homes.set(key(c), c);
  }

  const defaultCards = cards.slice();
  const defaultPins = [...pins];
  const id = c => JSON.stringify(c.type === 'data' ? ['data',c.name,c.city,c.hub] : [c.type,c.groupId,c.parcel]);
  const pinned = c => c.type === 'chat' && pins.has(c.groupId);
  let editing = false;
  let disposed = false;
  let writes = Promise.resolve();
  const previewKey = 'mss.synthetic.board.v1';
  if (demo) {
    try { layout = JSON.parse(localStorage.getItem(previewKey)); } catch {}
    if (Array.isArray(layout?.metrics)) {
      cards = cards.filter(c=>c.type!=='data');
      for (const item of layout.metrics) {
        if (item?.type==='data' && Object.hasOwn(catalog.metrics,item.name) &&
            catalog.cities.includes(item.city) && (!item.hub || catalog.hubs.includes(item.hub))) {
          cards.push({...item, type:'data'});
        }
      }
    }
  }
  if (Array.isArray(layout?.order) && Array.isArray(layout.pins)) {
    if(loadMetric) for(const key of layout.order){
      const [type,name,city,hub]=JSON.parse(key);
      if(type==='data')cards.push({type,name,city,hub});
    }
    const ranks = new Map(layout.order.map((value,index)=>[value,index]));
    cards.sort((a,b)=>(ranks.get(id(a)) ?? Infinity)-(ranks.get(id(b)) ?? Infinity));
    pins.clear();
    cards.filter(c=>c.type==='chat' && layout.pins.includes(c.groupId)).forEach(c=>pins.add(c.groupId));
  }

  function save() {
    const state = {order:cards.map(id),pins:[...pins]};
    if (demo) state.metrics = cards.filter(c=>c.type==='data');
    const status = $('save-status');
    if (!demo && !saveLayout) {
      status.textContent = 'Changes are temporary in this pilot.';
      return;
    }
    status.textContent = 'Saving…';
    writes = writes.then(async()=>{
      if (disposed) return;
      if (demo) localStorage.setItem(previewKey,JSON.stringify(state));
      else await saveLayout(state);
      status.textContent = demo ? 'Layout saved in this browser.' : 'Layout saved.';
    }).catch(error=>{status.textContent = error.message || 'Could not save. Reload and try again.';});
  }

  function move(card, target) {
    if (!target || target===card || pinned(card)!==pinned(target)) return;
    const index = cards.indexOf(target);
    cards.splice(cards.indexOf(card),1);
    cards.splice(index,0,card);
    save();
    draw();
    [...grid.children].find(el=>el.card===card)?.querySelector('.handle').focus();
  }

  function controls(card,visible) {
    const peers = visible.filter(c=>pinned(c)===pinned(card));
    const index = peers.indexOf(card);
    const row = element('div',null,'reorder');
    const handle = button('⠿ Move',()=>{},'handle');
    handle.setAttribute('aria-label','Move '+card.name+' with arrow keys or drag');
    const earlier = button('↑',()=>move(card,peers[index-1]));
    const later = button('↓',()=>move(card,peers[index+1]));
    earlier.setAttribute('aria-label','Move '+card.name+' earlier');
    later.setAttribute('aria-label','Move '+card.name+' later');
    earlier.disabled = !index;
    later.disabled = index===peers.length-1;
    handle.onkeydown = e=>{
      const delta = {ArrowLeft:-1,ArrowUp:-1,ArrowRight:1,ArrowDown:1}[e.key];
      if (delta) { e.preventDefault(); move(card,peers[index+delta]); }
    };
    let target;
    handle.onpointerdown = e=>{
      if (!e.isPrimary || e.button!==0) return;
      handle.setPointerCapture(e.pointerId);
      handle.closest('.card').classList.add('moving');
    };
    handle.onpointermove = e=>{
      if (!handle.hasPointerCapture(e.pointerId)) return;
      if (e.clientY<64 || e.clientY>innerHeight-64) window.scrollBy(0,e.clientY<64?-22:22);
      target?.classList.remove('drop');
      target = root.elementFromPoint(e.clientX,e.clientY)?.closest('.card');
      if (target && peers.includes(target.card)) target.classList.add('drop');
    };
    handle.onlostpointercapture = ()=>{
      target?.classList.remove('drop');
      handle.closest('.card')?.classList.remove('moving');
      target=null;
    };
    handle.onpointerup = ()=>move(card,target?.card);
    row.append(handle,earlier,later);
    return row;
  }

  $('edit').onclick=()=>{
    editing=!editing;
    onlyChats=false;
    $('edit').textContent=editing?'Done':'Arrange';
    $('reset').hidden=!editing;
    $('filter').disabled=editing;
    draw();
  };
  $('reset').onclick=()=>{
    if (!confirm('Restore the default order, pins and data cards? Your homes, chats and photos will stay.')) return;
    cards=defaultCards.slice();
    pins.clear();
    defaultPins.forEach(group=>pins.add(group));
    save();
    draw();
  };

  function picture(c) {
    const img = element('img',null,'house');
    img.alt = c.photo ? 'Photo of '+c.name : '';
    img.onerror=()=>{img.onerror=null;img.alt='';img.src='/assets/portal-house.webp';};
    img.src=c.photo || '/assets/portal-house.webp';
    return img;
  }

  function photoPanel(c) {
    const panel=element('div',null,'photo-panel');
    const img=picture(c);
    panel.append(img);
    if (!demo && !c.canUpload) return panel;
    const field=element('input');
    field.type='file';
    field.accept='image/jpeg,image/png,image/webp';
    field.hidden=true;
    const pick=button(c.photo?'Replace photo':'Add photo',()=>field.click());
    const note=element('small',demo?'Preview only. Photos stay in this tab.':'This photo is shared with everyone in this home’s group.');
    note.setAttribute('role','status');
    field.onchange=async()=>{
      const file=field.files[0];
      field.value='';
      if (!file) return;
      if (!['image/jpeg','image/png','image/webp'].includes(file.type) || file.size>25*1024*1024) {
        note.textContent='Choose a JPEG, PNG or WebP up to 25 MB.';
        return;
      }
      pick.disabled=true;
      note.textContent='Preparing photo…';
      try {
        const bitmap=await createImageBitmap(file);
        const scale=Math.min(1,1440/Math.max(bitmap.width,bitmap.height));
        const canvas=element('canvas');
        canvas.width=Math.max(1,Math.round(bitmap.width*scale));
        canvas.height=Math.max(1,Math.round(bitmap.height*scale));
        const ctx=canvas.getContext('2d',{alpha:false});
        ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
        bitmap.close();
        const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/webp',0.84));
        if (!blob || blob.type!=='image/webp' || blob.size>4194304 || disposed) throw Error();
        if (!demo) {
          if (!confirm('Share this photo with everyone in this home’s group?')) {
            note.textContent='Photo unchanged.';
            return;
          }
          note.textContent='Uploading…';
          const response=await fetch(c.photoUrl,{method:'PUT',body:blob,headers:{'X-Portal-Request':'1'}});
          if (!response.ok) throw Error();
        }
        if (disposed) return;
        if (c.photo?.startsWith('blob:')) URL.revokeObjectURL(c.photo);
        c.photo=URL.createObjectURL(blob);
        img.src=c.photo;
        img.alt='Photo of '+c.name;
        pick.textContent='Replace photo';
        note.textContent=demo?'Preview only. Photo resets on reload.':'Photo saved.';
        draw();
      } catch {
        note.textContent='Unable to save this photo. Try a smaller image or reload.';
      } finally {pick.disabled=false;}
    };
    panel.append(field,pick,note);
    return panel;
  }

  function show(title) {
    $('title').textContent = title;
    content.replaceChildren();
    modal.showModal();
  }

  let exitThread;
  let returnTo;
  const drafts = new Map();
  function conversation(c,topic) {
    const token = crypto.randomUUID();
    const property = routes.get(history.state?.portalView)?.pair;
    routes.set(token,{chat:c.groupId, property,topic});
    history.pushState({portalView:token},'');
    navigate();
  }

  function openThread(c,property,topic) {
    const page = element('div');
    const previous = [...document.body.children].filter(el=>!el.inert);
    const overflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow='hidden';
    previous.forEach(el=>el.inert=true);
    document.body.append(page);
    const surface = page.attachShadow({mode:'open'});
    surface.append(root.querySelector('style,link').cloneNode(true));
    const main = element('main',null,'conversation');
    surface.append(main);
    const header = element('header',null,'thread-header');
    const back = button('‹ Back',()=>history.back(),'thread-back');
    back.setAttribute('aria-label',property?'Back to property':'Back to Home');
    const info = element('div');
    const heading = element('h1',c.name);
    heading.tabIndex=-1;
    info.append(heading,element('small',c.who));
    if(property && homes.has(property))info.append(element('small',[homes.get(property).name,topic].filter(Boolean).join(' · '),'home-context'));
    header.append(back,info);
    const thread = element('div',null,'messages');
    thread.id='thread';
    thread.setAttribute('role','log');
    thread.setAttribute('aria-label','Conversation');
    thread.tabIndex=0;
    const feed = element('div',null,'feed');
    thread.append(feed);
    const status = element('small',demo?'Preview only · Nothing is sent':'Connecting…');
    status.setAttribute('role','status');
    const composer = element('footer',null,'composer');
    const form = element('form',null,'message-form');
    const field = element('textarea');
    field.rows=1;
    field.placeholder='Write a message';
    field.setAttribute('aria-label','Message');
    field.maxLength=4000;
    field.value=drafts.get(c.groupId)||'';
    const send=element('button','Send','send');
    send.disabled=true;
    form.append(field,send);
    composer.append(status,form);
    main.append(header,thread,composer);
    let live, timer, attempts=0, closed=false, pending;
    let ready=demo;
    const viewport=window.visualViewport;
    function resize(){
      const nearEnd=thread.scrollHeight-thread.scrollTop-thread.clientHeight<80;
      main.style.height=(viewport?.height || innerHeight)+'px';
      main.style.top=(viewport?.offsetTop || 0)+'px';
      if (nearEnd) thread.scrollTop=thread.scrollHeight;
    }
    function enable(){
      send.disabled=!ready || !field.value.trim() || !!pending;
      field.style.height='auto';
      field.style.height=Math.min(112,field.scrollHeight+2)+'px';
    }
    const receipt=element('div',null,'agent-receipt');
    function showReceipt(value){
      const nearEnd=thread.scrollHeight-thread.scrollTop-thread.clientHeight<90;
      receipt.remove();
      if (!value?.label) return;
      receipt.textContent=value.label;
      receipt.dataset.tone=value.tone;
      feed.append(receipt);
      if (nearEnd) thread.scrollTop=thread.scrollHeight;
    }
    function bubble(author,text,mine,time){
      const bottom=thread.scrollHeight-thread.scrollTop-thread.clientHeight<90;
      const line=element('article',null,mine?'outgoing':'incoming');
      const stamp=time ? new Date(time).toLocaleTimeString([], {hour:'numeric',minute:'2-digit'}) : '';
      line.append(element('small',[mine?'You':author,stamp].filter(Boolean).join(' · ')),element('p',text));
      feed.append(line);
      if (bottom || mine) thread.scrollTop=thread.scrollHeight;
    }
    function connect(){
      if (closed) return;
      const url=new URL('/api/portal/conversation',location.origin);
      url.protocol=location.protocol==='https:'?'wss:':'ws:';
      url.searchParams.set('group',c.groupId);
      live=new WebSocket(url);
      live.onmessage=event=>{
        if (closed || live!==event.target) return;
        const data=JSON.parse(event.data);
        if (data.type==='init') {
          ready=true;
          attempts=0;
          feed.replaceChildren();
          for (const m of data.messages) bubble(m.sender_name,m.message_body,m.mine,m.created_at);
          showReceipt(data.agent_status);
          thread.scrollTop=thread.scrollHeight;
          status.textContent=pending?'Delivery uncertain. Check the conversation before resending.':'Connected';
          pending=null;
          enable();
        } else if (data.message) {
          if (data.type==='agent_reply') showReceipt(null);
          const m=data.message;
          bubble(m.sender_name,m.message_body,m.mine,m.created_at);
          if (m.mine && pending===m.message_body) {
            if (field.value.trim()===pending) field.value='';
            pending=null;
            status.textContent='Connected';
            enable();
          }
        } else if (data.type==='agent_status') showReceipt(data.status);
      };
      live.onclose=event=>{
        if (closed) return;
        ready=false;
        enable();
        if (event.code===4001 || attempts>=3) {
          feed.replaceChildren();
          status.textContent='Chat unavailable. Return to Home and refresh your access.';
          return;
        }
        status.textContent='Reconnecting…';
        timer=setTimeout(connect,1000*2**attempts++);
      };
    }

    field.oninput=enable;
    field.onkeydown=e=>{
      if (e.key==='Enter' && !e.shiftKey && !e.isComposing && matchMedia('(pointer:fine)').matches) {
        e.preventDefault();
        if (!send.disabled) form.requestSubmit();
      }
    };
    form.onsubmit=e=>{
      e.preventDefault();
      const text=field.value.trim();
      if (!text || !ready || pending) return;
      if (demo) {
        const now=new Date().toISOString();
        c.messages.push(['You',text,now]);
        bubble('You',text,true,now);
        field.value='';
      } else if (live?.readyState===WebSocket.OPEN) {
        pending=text;
        status.textContent='Sending…';
        live.send(JSON.stringify({type:'message',text}));
      }
      enable();
      field.focus({preventScroll:true});
    };
    function escape(e){ if(e.key==='Escape') history.back(); }
    window.addEventListener('keydown',escape);
    viewport?.addEventListener('resize',resize);
    viewport?.addEventListener('scroll',resize);
    window.addEventListener('resize',resize);
    window.dispatchEvent(new Event('portal-thread-open'));
    resize();
    if (demo) {
      c.unread=false;
      for (const [from,text,time] of c.messages) bubble(from,text,from==='You',time);
    } else if (liveChat) connect();
    else {
      status.textContent='Messaging is not enabled for this pilot.';
      form.hidden=true;
    }
    enable();
    heading.focus({preventScroll:true});
    thread.scrollTop=thread.scrollHeight;
    exitThread=()=>{
      closed=true;
      clearTimeout(timer);
      live?.close();
      drafts.set(c.groupId,field.value);
      viewport?.removeEventListener('resize',resize);
      viewport?.removeEventListener('scroll',resize);
      window.removeEventListener('resize',resize);
      window.removeEventListener('keydown',escape);
      page.remove();
      previous.forEach(el=>el.inert=false);
      document.documentElement.style.overflow=overflow;
      exitThread=null;
      returnTo=c;
      window.dispatchEvent(new Event('portal-thread-close'));
    };
  }

  function renderPlan(block,c,title,chat){
    const plan=c.plan;
    if(!plan)return;
    const maintenance=title==='Maintenance';
    const rows=maintenance?plan.tasks:plan.milestones;
    const date=value=>new Date(value.slice(0,10)+'T12:00:00Z').toLocaleDateString('en-US',
      {month:'short',day:'numeric',year:'numeric',timeZone:'UTC'});
    if(!maintenance && rows.length){
      const progress=element('progress');
      progress.max=rows.length;
      progress.value=rows.filter(r=>r.done).length;
      progress.setAttribute('aria-label','Shared milestones completed');
      block.append(progress);
    }
    for(const row of rows){
      const line=element('div',null,'plan-row');
      const late=!row.done && row.due && row.due<plan.today;
      const when=row.done?'Complete':!row.due?'Date to come':row.due===plan.today?'Due today':
        (late?'Overdue · ':'Due ')+date(row.due);
      line.append(element('small',when,row.done?'finished':late?'late':''),element('b',row.label));
      if(row.last)line.append(element('small','Last completed '+date(row.last)));
      block.append(line);
    }
    if(chat)block.append(button('Ask Joe about '+title.toLowerCase(),()=>conversation(chat,title)));
  }

  function viewHome(card, section = 'Overview') {
    // Keep identifiers out of the URL and browser history. Resolve only from
    // this mount's authorized group + parcel pairs, including on Forward.
    const route = crypto.randomUUID();
    routes.set(route, {pair:key(card), section});
    history.pushState({portalView:route}, '');
    navigate();
  }

  function navigate() {
    const route = routes.get(history.state?.portalView);
    if (exitThread) {
      exitThread();
      draw();
    }
    if (route?.chat) {
      const chat=cards.find(item=>item.type==='chat' && item.groupId===route.chat);
      if (chat) return openThread(chat,route.property,route.topic);
    }
    const c = route && homes.get(route.pair);
    if (modal.open) modal.close();
    const page = $('property');
    page.replaceChildren();
    page.hidden = !c;
    $('overview').hidden = !!c;
    onView?.(!!c);
    if (!c) {
      [...grid.children].find(el=>el.card===(returnTo || lastHome))?.querySelector('.open').focus({preventScroll:true});
      returnTo=null;
      return;
    }
    const chat = cards.find(item => item.type === 'chat' && item.groupId === c.groupId);
    const back = button('← Back to Home', () => history.back());
    const heading = element('h1',c.name);
    heading.tabIndex = -1;
    const links = element('div',null,'tools');
    page.append(back,heading,element('small',c.city + ' · My Homes'),photoPanel(c),links);
    const sections = new Map();
    for (const [title,summary] of Object.entries(c.sections)) {
      const block = element('article');
      block.tabIndex = -1;
      block.append(element('h2',title),element('p',summary));
      if (!demo && (title==='Maintenance'||title==='Listing prep'))renderPlan(block,c,title,chat);
      if (title === 'Documents' && !demo) {
        for (const doc of c.files || []) {
          const link=element('a',doc.title + (doc.date ? ' · '+doc.date : '')+' ↓','document-link');
          link.href='/api/portal/file?'+new URLSearchParams({group:c.groupId,parcel:c.parcel,id:doc.id});
          link.referrerPolicy='no-referrer';
          link.download='';
          block.append(link);
        }
      }
      if (title === 'Overview' && chat) block.append(button('Chat with Joe · '+chat.name,()=>conversation(chat)));
      sections.set(title,block);
      links.append(button(title,()=>{block.focus();block.scrollIntoView({block:'start'});}));
      page.append(block);
    }
    if (returnTo) {
      returnTo=null;
      page.querySelector('article button')?.focus({preventScroll:true});
    } else if (route.section === 'Overview') {
      heading.focus({preventScroll:true});
      window.scrollTo(0,0);
    } else {
      const target=sections.get(route.section);
      target?.focus();
      target?.scrollIntoView({block:'start'});
    }
  }

  function showFiles() {
    show('Shared files');
    for (const home of homes.values()) {
      if (!home.sections.Documents) continue;
      const entry = button(home.name + ' →', () => {
        modal.close();
        viewHome(home,'Documents');
      });
      content.append(entry, element('small',home.sections.Documents));
    }
  }

  const loads=new Map();
  function renderMetric(c,target){
    const key=id(c);
    target.textContent='Loading…';
    if(!loads.has(key)){
      loads.set(key,loadMetric(c).then(data=>formatMetric(c,data)).catch(()=>null));
    }
    const pending=loads.get(key);
    pending.then(info=>{
      if(disposed || loads.get(key)!==pending)return;
      if(!info){target.textContent='Data unavailable · Tap to retry';return;}
      target.replaceChildren(element('strong',info.value));
      if(info.scale){
        const meter=element('span',null,'scale');
        const fill=element('span');
        fill.style.width=Math.max(0,Math.min(100,parseFloat(info.value)/info.scale*100))+'%';
        meter.append(fill);
        meter.setAttribute('aria-hidden','true');
        target.append(meter);
      }
      const facts=element('span',null,'facts');
      for(const [title,value] of info.facts){
        const fact=element('span');
        fact.append(element('small',title),element('span',value));
        facts.append(fact);
      }
      target.append(facts,element('small',info.source,'asof'));
    });
  }
  function refreshMetrics(){
    if(document.hidden || disposed || !loadMetric)return;
    loads.clear();
    for(const box of grid.children){
      const target=box.querySelector('.reading');
      if(target)renderMetric(box.card,target);
    }
  }
  const refreshTimer=loadMetric && setInterval(refreshMetrics,300000);
  if(loadMetric)document.addEventListener('visibilitychange',refreshMetrics);
  function addMetric() {
    show('Add data');
    const form = element('form');
    function choose(title, choices) {
      const label = element('label', title);
      const select = element('select');
      for (const choice of choices) select.add(new Option(choice,choice));
      label.append(select);
      form.append(label);
      return select;
    }
    const metric = choose('Data point',Object.keys(catalog.metrics));
    const city = choose('City',catalog.cities);
    const destination = choose('Commute destination',catalog.hubs);
    metric.onchange = () => {
      destination.disabled = !catalog.metrics[metric.value].commute;
      destination.parentElement.hidden = destination.disabled;
    };
    metric.onchange();
    const feedback = element('div');
    feedback.id = 'feedback';
    feedback.setAttribute('role','status');
    form.append(feedback,element('button','Add to Home','send'));
    form.onsubmit = event => {
      event.preventDefault();
      const hub = destination.disabled ? null : destination.value;
      const name = metric.value;
      const cityName = city.value;
      if (cards.some(c=>c.type==='data' && c.name===name && c.city===cityName && (c.hub || null)===hub)) {
        feedback.textContent = 'This card is already on Home.';
        return;
      }
      if(cards.length>=300){feedback.textContent='Remove a card before adding another.';return;}
      const config = catalog.metrics[name];
      const value = demo && config.values[catalog.cities.indexOf(cityName)];
      cards.push(!demo ? {type:'data',name,city:cityName,hub} : {type:'data', name, city:cityName, hub, value:hub ? (value + destination.selectedIndex * 3)+' min' : value});
      onlyChats = false;
      save();
      modal.close();
      draw();
      grid.lastElementChild.querySelector('button').focus();
    };
    content.append(form);
  }

  function draw() {
    const focused = root.activeElement?.closest('.card')?.card;
    const visible = cards.filter(c => !onlyChats || c.type === 'chat');

    visible.sort((a,b) => Number(pinned(b)) - Number(pinned(a)));
    grid.replaceChildren();
    $('filter').hidden = !cards.some(c=>c.type !== 'chat');
    $('filter').textContent = onlyChats ? 'Show all cards' : 'Show chats only';
    $('add').hidden = !catalog || !Object.keys(catalog.metrics).length;
    onSummary?.(cards.filter(c=>c.unread).length,homes.size);
    for (const c of visible) {
      const box = element('article', null, pinned(c) ? 'card pinned' : 'card');
      box.card = c;
      const label = c.type === 'chat' ? (pinned(c) ? 'Pinned chat' : 'Chat') : c.type === 'home' ? 'My Homes' : c.type === 'files' ? 'Files' : 'On your radar';
      const tag = element('span',c.type==='data' && !demo ? c.city : label,'tag');
      tag.insertAdjacentHTML('afterbegin', icon(c.type==='data' && Object.hasOwn(metricIcons,c.name)?c.name:c.type));
      const name = element('b',c.name);
      if (c.unread) name.append(element('span','New','badge'));
      const open = button('', () => {
        if (c.type === 'chat') return conversation(c);
        if (c.type === 'home') {
          lastHome = c;
          return viewHome(c);
        }
        if (c.type === 'files') {
          lastHome = c;
          return showFiles();
        }
        if (c.type !== 'data') return;
        show(c.name);
        content.append(element('p',[c.city,c.hub,c.value].filter(Boolean).join(' · ')));
        if(loadMetric){
          const reading=element('div',null,'reading');
          content.append(reading,button('Refresh data',()=>{
            loads.delete(id(c));
            renderMetric(c,reading);
          }));
          renderMetric(c,reading);
        }
        content.append(button('Remove from Home',()=>{
          cards.splice(cards.indexOf(c),1);
          save();
          modal.close();
          $('add').focus();
        }));
      },c.type==='data' ? 'open metric' : 'open');
      if(c.type==='data' && loadMetric){
        open.append(tag,name);
        if(c.hub)open.append(element('small',c.hub));
      }else open.append(tag,name,element('small', c.who || [c.city,c.hub].filter(Boolean).join(' → ')));
      box.append(open);
      if (c.type === 'chat') {
        if (c.messages?.length) open.append(element('small',c.messages.at(-1).join(' · ')));
        const pin = button('',()=>{
          if (pins.has(c.groupId)) pins.delete(c.groupId);
          else pins.add(c.groupId);
          save();
          draw();
          [...grid.children].find(el=>el.card===c).querySelector('.pin').focus();
        },'pin');
        pin.title = (pinned(c) ? 'Unpin ' : 'Pin ') + c.name;
        pin.setAttribute('aria-label',pin.title);
        pin.setAttribute('aria-pressed',pinned(c));
        pin.innerHTML = icon('pin');
        box.append(pin);
      } else if (c.type === 'home') {
        open.prepend(picture(c));
        if (c.task) box.append(button(c.detail+' →',()=>{
          lastHome = c;
          viewHome(c,c.task);
        },'task'));
      } else if (c.type === 'data') {
        if(loadMetric){
          const target=element('span',null,'reading');
          open.append(target);
          renderMetric(c,target);
        }else open.append(element('strong', c.value));
        if (c.points) {
          const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
          const path = document.createElementNS(svg.namespaceURI,'polyline');
          svg.setAttribute('viewBox','0 0 230 36');
          svg.setAttribute('aria-hidden','true');
          path.setAttribute('points',c.points);
          path.setAttribute('stroke','#87dacf');
          path.setAttribute('stroke-width','2');
          path.setAttribute('fill','none');
          svg.append(path);
          open.append(svg);
        }
      }
      if (editing) box.prepend(controls(c,visible));
      grid.append(box);
    }
    if (focused && !modal.open && !$('overview').hidden) {
      [...grid.children].find(el=>el.card===focused)?.querySelector('.open').focus({preventScroll:true});
    }
  }

  $('close').onclick = () => modal.close();
  modal.onclose = () => { content.replaceChildren(); draw(); };
  $('add').onclick = addMetric;
  $('filter').onclick = () => { onlyChats = !onlyChats; draw(); };
  window.addEventListener('popstate',navigate);
  draw();
  return () => {
    exitThread?.();
    drafts.clear();
    window.removeEventListener('popstate',navigate);
    modal.onclose = null;
    if (modal.open) modal.close();
    clearInterval(refreshTimer);
    document.removeEventListener('visibilitychange',refreshMetrics);
    loads.clear();
    disposed = true;
    for (const c of homes.values()) if (c.photo?.startsWith('blob:')) URL.revokeObjectURL(c.photo);
    host.remove();
  };
};
})();
