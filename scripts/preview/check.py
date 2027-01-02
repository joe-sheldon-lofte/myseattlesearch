from playwright.sync_api import sync_playwright

with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path='/usr/bin/chromium')
 for w in [375,1280]:
  p=b.new_page(viewport={'width':w,'height':900})
  p.set_default_timeout(2500)
  p.on('pageerror',lambda e:print(e))
  p.goto('http://localhost:3000/welcome/')
  assert p.locator('.card').count()==9
  assert p.evaluate('document.documentElement.scrollWidth<=innerWidth')
  p.get_by_title('Pin Maple Street',exact=True).click()
  assert 'Maple Street' in p.locator('.open').nth(1).inner_text()
  p.locator('#filter').click()
  assert p.locator('.card').count()==4
  p.locator('.open').nth(1).click()
  p.fill('input','Demo reply')
  p.click('.send')
  p.keyboard.press('Escape')
  p.locator('.open').first.click()
  assert 'Demo reply' not in p.inner_text('#thread')
  p.click('#close')
  p.get_by_title('Unpin Maple Street',exact=True).click()
  print(w,'passed')
