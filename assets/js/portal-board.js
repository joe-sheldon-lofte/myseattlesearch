// A board instance owns only the current account's transient UI state.
(() => {
'use strict';
const icons={files:'M2 6h8l2 3h10v11H2z',pin:'M14 3l7 7-3 1-4 4-1 5-9-9 5-1 4-4zM9 15l-6 6',chat:'M4 4h16v13H9l-5 4zM8 9h8M8 13h5',home:'M2 11l10-8 10 8M5 10v11h14V10M10 21v-7h4v7',data:'M3 20h18M5 16v-4m6 4V4m6 12V8'}
const icon=k=>'<svg class="icon" aria-hidden="true" viewBox="0 0 24 24"><path d="'+icons[k]+'"/></svg>'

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

window.mountPortalBoard = function(container, { cards, catalog, layout, saveLayout, demo = false, onView, onSummary }) {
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

  function conversation(c) {
    show(c.name);
    content.append(element('small', c.who));
    if (!demo) {
      content.append(element('p', 'Messaging for this group will be available here soon.'));
      return;
    }
    c.unread = false;
    const thread = element('div');
    thread.id = 'thread';
    thread.setAttribute('aria-live','polite');
    function bubble([author, text]) {
      thread.append(element('p', author + ' · ' + text, author === 'You' ? 'mine' : ''));
    }
    c.messages.forEach(bubble);
    const form = element('form', null, 'row');
    const field = element('input');
    field.maxLength = 400;
    field.required = true;
    field.placeholder = 'Try a reply';
    field.setAttribute('aria-label','Sample message');
    form.append(field, element('button','Simulate','send'));
    form.onsubmit = event => {
      event.preventDefault();
      if (!field.value.trim()) return;
      const message = ['You', field.value.trim()];
      c.messages.push(message);
      bubble(message);
      field.value = '';
      thread.scrollTop = thread.scrollHeight;
      field.focus();
    };
    content.append(thread,form,element('small','Preview only. Nothing is sent.'));
    thread.scrollTop = thread.scrollHeight;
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
    const c = route && homes.get(route.pair);
    if (modal.open) modal.close();
    const page = $('property');
    page.replaceChildren();
    page.hidden = !c;
    $('overview').hidden = !!c;
    onView?.(!!c);
    if (!c) {
      [...grid.children].find(el=>el.card===lastHome)?.querySelector('.open').focus({preventScroll:true});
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
      if (title === 'Overview' && chat) block.append(button('Chat with Joe · '+chat.name,()=>conversation(chat)));
      sections.set(title,block);
      links.append(button(title,()=>block.focus()));
      page.append(block);
    }
    if (route.section === 'Overview') {
      heading.focus({preventScroll:true});
      window.scrollTo(0,0);
    } else sections.get(route.section)?.focus();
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
      const config = catalog.metrics[name];
      const value = config.values[catalog.cities.indexOf(cityName)];
      cards.push({type:'data', name, city:cityName, hub, value:hub ? (value + destination.selectedIndex * 3)+' min' : value});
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
    $('add').hidden = !catalog;
    onSummary?.(cards.filter(c=>c.unread).length,homes.size);
    for (const c of visible) {
      const box = element('article', null, pinned(c) ? 'card pinned' : 'card');
      box.card = c;
      const label = c.type === 'chat' ? (pinned(c) ? 'Pinned chat' : 'Chat') : c.type === 'home' ? 'My Homes' : c.type === 'files' ? 'Files' : 'On your radar';
      const tag = element('span',label,'tag');
      tag.insertAdjacentHTML('afterbegin', icon(c.type));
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
        content.append(button('Remove from Home',()=>{
          cards.splice(cards.indexOf(c),1);
          save();
          modal.close();
          $('add').focus();
        }));
      },c.type==='data' ? 'open metric' : 'open');
      open.append(tag,name,element('small', c.who || [c.city,c.hub].filter(Boolean).join(' → ')));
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
        open.append(element('strong', c.value));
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
    window.removeEventListener('popstate',navigate);
    modal.onclose = null;
    if (modal.open) modal.close();
    disposed = true;
    for (const c of homes.values()) if (c.photo?.startsWith('blob:')) URL.revokeObjectURL(c.photo);
    host.remove();
  };
};
})();
