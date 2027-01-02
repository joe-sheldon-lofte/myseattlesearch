pending=False
# Run from site root after Eleventy build with Python Playwright and Chromium installed.
from playwright.sync_api import sync_playwright, expect
from urllib.parse import urlsplit
from pathlib import Path
url='https://example.test/welcome/'
def route(r):
 global name,layout
 parsed=urlsplit(r.request.url)
 if parsed.hostname!='example.test':return r.abort()
 path=parsed.path
 if path=='/welcome/':return r.fulfill(path='_site/welcome/index.html')
 if path.startswith('/api/portal/'):
  key=path.split('/portal/')[1]
  status=200
  data={'ok':True}
  if key=='auth/me':data.update(authenticated=bool(name),user=dict(first_name=name,email=name+'@test.invalid'))
  elif key=='auth/devices':data.update(devices=[dict(label='Test device')])
  elif key=='auth/peek':data.update(email='Alex@test.invalid',existing=True)
  elif key=='auth/redeem':
   name='Alex'
   data.update(passkey_count=1)
  elif key.startswith('auth/logout'):name=''
  elif key=='layout':
   if r.request.method=='PUT':
    layout=r.request.post_data_json
    assert r.request.headers['x-portal-request']=='1'
   data.update(revision='sample',layout=layout,catalog=dict(cities=['Bellevue','Seattle'],hubs=['South Lake Union (Seattle)','Downtown Bellevue'],metrics={'Weather':{},'Commute time':{'commute':True}}))
  elif key=='metric':
   assert 'city=Bellevue' in parsed.query
   data.update(data=dict(temp=42,humidity=72,wind=5,drive='18',return_drive='19',transit='31',return_transit='32'))
  elif key=='photo':
   assert r.request.method=='PUT'
   assert r.request.post_data_buffer[8:16] in (b'WEBPVP8 ',b'WEBPVP8X')
   assert r.request.headers['x-portal-request']=='1'
  elif key=='home':
   status=mode
   data.update(ok=status==200,data=dict(groups=[dict(id=str(i),label=name+str(i),type='individual' if i==0 else 'shared') for i in range(count)]))
   if name=='Pilot':
    data['data'].update(chat=True,layouts=True,homes=[dict(groupId='0',parcel='a',address='Sample home',files=[dict(title='Inspection report',id='abc')],status='unverified' if pending else 'verified',canUpload=not pending,plan=None if pending else dict(
      today='2027-01-02',active=True,tasks=[dict(label='Change filter',due='2027-01-01',last='2026-10-01')],
      milestones=[dict(label='Photography',due='2027-02-01',done=False),dict(label='Painting',done=True)]))])
  else:raise Exception(key)
  return r.fulfill(status=status,json=data)
 f=Path(path[1:])
 if f.is_file() and (path.endswith(('.css','.webp')) or path in ['/assets/js/portal.js','/assets/js/portal-board.js']):return r.fulfill(path=f)
 r.abort()
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path='/usr/bin/chromium',headless=True)
 for width in [375,1280]:
  name='';mode=200;count=4
  p=b.new_page(viewport=dict(width=width,height=850))
  p.set_default_timeout(3500)
  p.set_default_navigation_timeout(20000)
  errors=[]
  p.on('pageerror',lambda e:errors.append(str(e)))
  p.on('dialog',lambda d:d.accept())
  p.route('**/*',route)
  def el(id):return p.locator('#portal-'+id)
  p.goto(url)
  expect(el('signin')).to_be_visible()
  p.goto(url+'?link=1#t=abcdefghijklmnop')
  el('confirm-btn').click()
  expect(el('groups').locator('.card')).to_have_count(4)
  expect(el('devices')).to_contain_text('Test device')
  assert p.url==url
  assert p.evaluate('document.documentElement.scrollWidth<=innerWidth')
  p.evaluate("window.dispatchEvent(new Event('pagehide'))")
  expect(el('groups')).to_be_empty()
  name='Jo'; count=1
  p.evaluate("window.dispatchEvent(new Event('pageshow'))")
  expect(el('groups').locator('.open')).to_contain_text('Jo0You and Joe')
  el('signout').click()
  expect(el('signin')).to_be_visible()
  expect(el('groups')).to_be_empty()
  name='Pat';mode=404
  p.reload()
  expect(el('devices')).to_contain_text('Test device')
  expect(el('dashboard')).to_be_hidden()
  mode=500
  p.reload()
  el('retry').wait_for()
  mode=200;count=0
  el('retry').click()
  expect(el('group-status')).to_contain_text('No groups')
  el('signout-all').click()
  expect(el('signin')).to_be_visible()
  name='Lee';mode=401
  p.reload()
  expect(el('signin')).to_be_visible()
  layout=None
  pending=False
  name='Pilot';mode=200;count=2
  p.reload()
  expect(p.locator('.card').filter(has_text='Sample home')).to_have_count(1)
  if width<600:
   expect(p.locator('.card').first).to_be_visible()
   print('card width',p.locator('.card').first.bounding_box()['width'])
   assert p.locator('.card').first.bounding_box()['width']>=width-36
  p.locator('#add').click()
  expect(p.get_by_label('Commute destination')).to_be_hidden()
  p.get_by_text('Add to Home',exact=True).click()
  expect(p.locator('.metric')).to_contain_text('42°F')
  p.locator('#add').click()
  p.get_by_label('Data point').select_option('Commute time')
  expect(p.get_by_label('Commute destination')).to_be_visible()
  p.get_by_text('Add to Home',exact=True).click()
  expect(p.locator('.metric').last).to_contain_text('min')
  expect(p.locator('#save-status')).to_have_text('Layout saved.')
  assert '42°F' not in str(layout)
  p.reload()
  expect(p.locator('.metric').first).to_contain_text('42°F')
  expect(p.locator('.metric').last).to_contain_text('South Lake Union')
  p.locator('.metric').first.click()
  p.get_by_text('Remove from Home',exact=True).click()
  expect(p.locator('.metric')).to_have_count(1)
  p.get_by_title('Pin Pilot1',exact=True).click()
  expect(p.locator('#save-status')).to_have_text('Layout saved.')
  p.reload()
  expect(el('groups').locator('.open').first).to_contain_text('Pilot1')
  p.get_by_text('Shared files',exact=True).click()
  p.get_by_text('Sample home →',exact=True).click()
  expect(p.locator('.document-link')).to_have_attribute('href','/api/portal/file?group=0&parcel=a&id=abc')
  p.go_back()
  p.get_by_text('Sample home',exact=True).click()
  if width<600:
   assert p.locator('.photo-panel').bounding_box()['width']>=width-36
  p.locator('.photo-panel input').set_input_files('assets/portal-house.webp')
  expect(p.locator('.photo-panel')).to_contain_text('Photo saved.')
  p.go_back()
  p.evaluate("""() => {
    window.opened = [];
    window.WebSocket = class {
      static OPEN=1;
      constructor(url){
        window.activeChat=this;
        this.readyState=1;
        window.opened.push(String(url));
        setTimeout(()=>this.receive({type:'init',agent_status:{label:'Seen • Joe will reply shortly',tone:'emerald'},messages:[
          {sender_name:'Joe',message_body:'Home visit on Tuesday?'}
        ]}),20);
      }
      receive(message){ this.onmessage({target:this,data:JSON.stringify(message)}); }
      send(data){
        const {text}=JSON.parse(data);
        setTimeout(()=>this.receive({type:'message',message:{mine:true,message_body:text}}),20);
      }
      close(code=1000){this.readyState=3;this.onclose({code});}
    }
  }""")
  el('groups').locator('.open').first.click()
  expect(p.locator('#thread')).to_contain_text('Home visit')
  assert p.evaluate('opened[0]')=='wss://example.test/api/portal/conversation?group=1'
  p.fill('textarea','Tuesday works')
  p.locator('.message-form .send').click()
  expect(p.locator('#thread .outgoing')).to_contain_text('Tuesday works')
  pill=p.locator('#thread .agent-receipt')
  for label in ['Seen • Joe is at a showing, replying soon','Seen • Pulling property & market comps','Seen • Joe will reply shortly']:
   p.evaluate("label=>activeChat.receive({type:'agent_status',status:{label,tone:'amber'}})",label)
   expect(pill).to_have_text(label)
   expect(pill).to_be_in_viewport()
   expect(p.locator('.composer')).to_contain_text('Connected')
  p.evaluate("activeChat.receive({type:'agent_reply',message:{sender_name:'Joe',message_body:'Thanks'}})")
  expect(pill).to_have_count(0)
  p.fill('textarea','unsent draft')
  p.evaluate('activeChat.close(1006)')
  p.wait_for_function('opened.length === 2')
  expect(p.locator('.composer')).to_contain_text('Connected')
  expect(pill).to_have_text('Seen • Joe will reply shortly')
  expect(p.locator('textarea')).to_have_value('unsent draft')
  p.evaluate('activeChat.close(4001)')
  expect(p.locator('#thread')).to_have_text('')
  expect(p.locator('.message-form .send')).to_be_disabled()
  p.click('.thread-back')
  p.locator('.conversation').wait_for(state='detached')
  el('groups').locator('.open').nth(1).click()
  expect(p.locator('textarea')).to_have_value('')
  p.go_back()
  p.locator('.conversation').wait_for(state='detached')
  p.locator('.task').click()
  expect(p.locator('.plan-row').first).to_contain_text('Overdue')
  expect(p.locator('.plan-row').first).to_contain_text('Oct 1, 2026')
  expect(p.locator('.property')).to_contain_text('1 of 2 shared milestones complete')
  p.get_by_text('Ask Joe about listing prep',exact=True).click()
  expect(p.locator('.home-context')).to_have_text('Sample home · Listing prep')
  assert p.evaluate('opened.at(-1)').endswith('group=0')
  p.click('.thread-back')
  expect(p.locator('.property')).to_be_visible()
  p.go_back()
  pending=True
  p.reload()
  p.get_by_text('Sample home',exact=True).click()
  expect(p.locator('.property')).to_contain_text('Home verification is pending')
  expect(p.locator('.plan-row')).to_have_count(0)
  assert not errors, errors
  print(width,'passed')
  p.close()
