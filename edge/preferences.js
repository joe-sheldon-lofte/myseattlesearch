const origin='https://myseattlesearch.com';
const headers={'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer','X-Robots-Tag':'noindex, nofollow, noarchive','X-Content-Type-Options':'nosniff'};
const json=(data,status=200)=>Response.json(data,{status,headers});
async function portalEmail(request,env){
 if(!env.PORTAL_PROXY_SECRET||!env.CAMPAIGNS)return null;
 const res=await env.CAMPAIGNS.fetch(new Request(new URL('/api/portal/auth/me',request.url),{headers:{
  'X-Portal-Proxy':env.PORTAL_PROXY_SECRET,'X-Portal-Client-Ip':request.headers.get('CF-Connecting-IP')||'',
  Cookie:request.headers.get('Cookie')||''}}));
 if(!res.ok)return null;
 const data=await res.json();
 return data.authenticated&&data.user?.email_verified?data.user.email:null;
}
export async function preferencesRoute(request,env){
 const {pathname,searchParams,origin:host}=new URL(request.url);
 if(host!==origin && host!=='https://www.myseattlesearch.com')return json({},404);
 if(pathname==='/unsubscribe/'||pathname==='/unsubscribe'){
  if(!['GET','HEAD'].includes(request.method))return json({},405);
  const nonce=crypto.randomUUID();
  return new Response(request.method==='HEAD'?null:page(nonce),{headers:{...headers,'Content-Type':'text/html; charset=utf-8',
    'Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; connect-src 'self'; style-src 'nonce-"+nonce+"'; script-src 'nonce-"+nonce+"'"}})
 }
 const one=pathname==='/unsubscribe/one-click';
 if(!one&&pathname!=='/unsubscribe/preferences')return json({},404);
 if(request.method!=='POST')return json({},405);
 try{
  const {success}=await env.EMAIL_PREF_LIMIT.limit({key:request.headers.get('CF-Connecting-IP')||'unknown'});
  if(!success)return json({error:'slow_down'},429);
  if(Number(request.headers.get('content-length'))>4096)return json({},413);
  const type=request.headers.get('content-type')?.split(';')[0];
  let input;
  if(one){
   if(!['application/x-www-form-urlencoded','multipart/form-data'].includes(type))return json({},415);
   const form=await request.formData();
   if(form.get('List-Unsubscribe')!=='One-Click')return json({},400);
   input={action:'one',token:searchParams.get('t')};
  }else{
   if(request.headers.get('origin')!==host||type!=='application/json'||request.headers.get('X-Preferences')!=='1')return json({},403);
   const {token,action,scope}=await request.json();
   if(typeof token!=='string'||token.length>1000||!['read','unsubscribe','subscribe'].includes(action)||
      (action!=='read'&&(typeof scope!=='string'||scope.length>60)))return json({},400);
   input={action,scope,token,verifiedEmail:token?null:await portalEmail(request,env)};
  }
  const result=await env.PREFERENCES.manage(input);
  return json(result,result.ok?200:400);
 }catch{return json({error:'unavailable'},503)}
}

function page(nonce){return `<!doctype html><html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#0f2d43"><title>Email preferences | The Neighborhood</title>
<style nonce="${nonce}">
*{box-sizing:border-box}body{margin:0;background:#0f2d43;color:#f6fbff;font:16px/1.5 system-ui,sans-serif}
main{max-width:720px;margin:auto;padding:max(30px,env(safe-area-inset-top)) 18px 56px}
header{padding-bottom:24px;border-bottom:1px solid #ffffff30}a{color:#ffc784;text-underline-offset:4px}
header a{font-weight:750;text-decoration:none;font-size:20px;color:white}header span,small{display:block;font-size:14px;color:#c2d9e7}
h1{font-size:clamp(28px,5vw,38px);letter-spacing:-.04em;margin:27px 0 7px}p{margin:6px 0 14px}
section{background:#183f59;border:1px solid #ffffff24;border-radius:14px;padding:18px;margin:14px 0;overflow-wrap:anywhere}
h2{font-size:18px;margin:0 0 4px}button,.link{display:inline-block;border:1px solid #ffffff50;border-radius:9px;color:white;background:#254f69;padding:11px 15px;font:600 15px/1.4 system-ui;cursor:pointer;text-decoration:none;min-height:44px;margin:9px 8px 0 0}
.primary{background:#ffb768;color:#102c40;border-color:transparent}button:focus-visible,a:focus-visible{outline:3px solid white;outline-offset:3px}
button:disabled{opacity:.6;cursor:wait}#notice{color:#ffce92;font-weight:600}#notice:empty{display:none}
footer{margin-top:22px;color:#c2d9e7;font-size:14px}small{margin-top:6px}
</style></head><body><main><header><a href="/">The Neighborhood</a><span>by Joe Sheldon</span></header>
<h1>Email preferences</h1><p id="notice" role="status" tabindex="-1"></p><div id="content">Checking your preferences…</div>
<noscript>Enable JavaScript to manage your email preferences or reply to the sender for help.</noscript>
<footer>Security messages and requested sign-in links are separate from optional emails.</footer></main>
<script nonce="${nonce}">
const box=document.getElementById('content'),notice=document.getElementById('notice');
const token=new URLSearchParams(location.hash.slice(1)).get('t')||'';
const el=(tag,text,parent=box)=>{const n=document.createElement(tag);n.textContent=text;parent.append(n);return n};
function login(parent){
 const a=el('a','Open secure sign-in',parent);a.className='link primary';a.href='/welcome/';a.target='_blank';a.rel='noopener noreferrer';
 const b=el('button','I’ve signed in',parent);b.onclick=()=>{history.replaceState(null,'','/unsubscribe/');location.reload()};
}
function action(parent,label,verb,scope){
 const b=el('button',label,parent);b.onclick=()=>{
  if(verb==='subscribe'&&!confirm('Confirm that you want to receive '+parent.querySelector('h2').textContent+' by email.'))return;
  update(verb,scope)
 };return b;
}
function render(data){
 box.replaceChildren();
 if(data.error){
  const card=el('section','');
  const access=['verify','invalid_link','verification_required'].includes(data.error);
  el('h2',data.error==='invalid_link'?'This email link is invalid or expired.':access?'Verify your email address':'We couldn’t confirm your preferences.',card);
  if(access){
   el('p','Use the link in a recent email to unsubscribe without signing in. Or sign in with the same email address in a new tab, then return here.',card);login(card)
  }else{
   el('p',data.error==='slow_down'?'Please wait a minute before trying again.':'Check your connection and reload your current preferences.',card);
   el('button','Reload preferences',card).onclick=()=>update('read');
  }
  return;
 }
 el('p','Managing email for '+data.masked);
 const all=el('section','');el('h2','All optional emails',all);
 if(data.blocked)el('p','You’re unsubscribed from all optional emails, including new lists. Contact Joe if you want to restart.',all);
 else action(all,'Unsubscribe from all optional emails','unsubscribe','all_optional').className='primary';
 const cats=data.categories.sort((a,b)=>Number(b.key===data.category)-Number(a.key===data.category));
 for(const c of cats){
  const panel=el('section','');el('h2',c.name,panel);if(c.description)el('p',c.description,panel);
  const off=c.status==='opted_out';
  el('small',data.blocked?'Off for all lists':off?'Unsubscribed':c.status==='opted_in'?'Subscribed':'No preference recorded',panel);
  if(!data.blocked&&!off)action(panel,'Unsubscribe from this list','unsubscribe',c.key);
  if(!data.blocked&&data.verified&&c.status!=='opted_in')action(panel,'Subscribe','subscribe',c.key)
 }
 if(!data.blocked&&!data.verified&&cats.length){
  const p=el('section','');el('h2','Want to subscribe?',p);el('p','Verify your email first, then return here.',p);login(p)
 }
}
async function update(action,scope){
 notice.textContent=action==='read'?'':'Saving…';
 box.querySelectorAll('button').forEach(b=>b.disabled=true);
 try{
  const res=await fetch('/unsubscribe/preferences',{method:'POST',headers:{'Content-Type':'application/json','X-Preferences':'1'},body:JSON.stringify({token,action,scope})});
  const data=await res.json();render(data);
  notice.textContent=data.ok&&action!=='read'?(action==='subscribe'?'Subscription saved.':scope==='all_optional'?'You’re unsubscribed from all optional emails.':'You’re unsubscribed from this list.'):'';
  if(notice.textContent)notice.focus()
 }catch{notice.textContent='';render({error:'unavailable'})}
}
update('read');
</script></body></html>`}
