# Run from site root after Eleventy build with Python Playwright and Chromium installed.
from playwright.sync_api import sync_playwright, expect
from urllib.parse import urlsplit
from pathlib import Path
url='https://example.test/welcome/'
def route(r):
 global name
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
  elif key=='home':
   status=mode
   data.update(ok=status==200,data=dict(groups=[dict(id=str(i),label=name+str(i),type='individual' if i==0 else 'shared') for i in range(count)]))
  else:raise Exception(key)
  return r.fulfill(status=status,json=data)
 f=Path(path[1:])
 if f.is_file() and (path.endswith('.css') or path in ['/assets/js/portal.js','/assets/js/portal-board.js']):return r.fulfill(path=f)
 r.abort()
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path='/usr/bin/chromium',headless=True)
 for width in [375,1280]:
  name='';mode=200;count=4
  p=b.new_page(viewport=dict(width=width,height=850))
  p.set_default_timeout(3500)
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
  assert not errors, errors
  print(width,'passed')
  p.close()
