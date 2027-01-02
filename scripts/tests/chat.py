"""Run in the site root after Eleventy. No real network requests."""
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect

def respond(route):
    path = urlsplit(route.request.url).path
    if path.startswith('/api/'):
        data = {'authenticated': False}
        if path.endswith('/init') and route.request.method=='POST':
            assert route.request.post_data_json['return_url'].endswith('/?city=Seattle#section')
            calls.append(path)
            data = {'status':'connected','customer':{'guest':True,'customer_uuid':'sample'},'groups':[]}
        if path.endswith('/init') and len(calls)>1:
            data = {'status':'verification_required'}
        return route.fulfill(json=data, headers={
            'Access-Control-Allow-Origin':'https://www.myseattlesearch.com',
            'Access-Control-Allow-Credentials':'true',
            'Access-Control-Allow-Headers':'content-type'
        })
    if path in ['/welcome/', '/livechat/']:
        return route.fulfill(path='_site'+path+'index.html')
    if path=='/assets/js/livechat.js' or path.endswith('.css'):
        local = Path(path[1:])
        if local.is_file():
            return route.fulfill(path=local)
    route.abort()

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path='/usr/bin/chromium')
    for prefix, path, fields, signout in [
        ('livechat','livechat','livechat','livechatSignoutBtn'),
        ('chatDrawer','welcome','drawer','chatSignoutBtn')
    ]:
        calls=[]
        page = browser.new_page(viewport={'width':390,'height':840})
        page.set_default_timeout(3500)
        page.route('**/*', respond)
        page.add_init_script("""window.WebSocket=class {
          constructor(url) {
            window.chatUrl=url;
            setTimeout(()=>this.onmessage({data:JSON.stringify({type:'init',messages:[
              {sender_name:'Guest',message_body:'Synthetic test',created_at:new Date().toISOString()}
            ]})}),10)
          }
          close(){}
        }""")
        page.goto('https://www.myseattlesearch.com/'+path+'/?city=Seattle&chat=open#section')
        page.wait_for_function("!location.search.includes('chat=open')")
        for key, value in [('FirstName','Alex'),('LastName','Test'),('Email','alex@example.org')]:
            page.fill('#'+fields+key,value)
        page.click('#'+prefix+'IntakeBtn')
        stream = page.locator('#'+prefix+'Stream')
        expect(stream).to_contain_text('Synthetic test')
        assert page.evaluate('window.chatUrl').endswith('room=user%3Asample')
        page.click('#'+signout)
        expect(stream).to_be_empty()
        for key, value in [('FirstName','Alex'),('LastName','Test'),('Email','alex@example.org')]:
            page.fill('#'+fields+key,value)
        page.click('#'+prefix+'IntakeBtn')
        expect(page.locator('#'+prefix+'Verify')).to_be_visible()
        print(path,'passed')
        page.close()
