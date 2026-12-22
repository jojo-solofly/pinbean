import asyncio, sys, os, json
from playwright.async_api import async_playwright
ROOT=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
async def main():
    code=open(sorted([os.path.join(ROOT,'tools',f) for f in os.listdir(os.path.join(ROOT,'tools')) if f.startswith('codes_')])[-1]).readline().strip()
    async with async_playwright() as p:
        b=await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
        pg=await b.new_page(viewport={'width':420,'height':900}, device_scale_factor=2)
        errs=[]; pg.on('pageerror', lambda e: errs.append(str(e))); pg.on('console', lambda m: errs.append(m.text) if m.type=='error' else None)
        await pg.goto('file://'+os.path.join(ROOT,'dist','index.html'))
        # wrong code
        await pg.fill('#codeInput','PD-XXXX-YYYY'); await pg.click('#codeBtn'); await pg.wait_for_selector('#codeErr:not(.hide)', timeout=15000)
        assert not await pg.is_hidden('#codeErr'), 'wrong code should show error'
        await pg.fill('#codeInput',code.lower()); await pg.click('#codeBtn'); await pg.wait_for_timeout(300)
        assert await pg.is_visible('#app'), 'app should unlock'
        await pg.set_input_files('#file', os.path.join(ROOT,'test_face.png')); await pg.wait_for_timeout(800)
        await pg.screenshot(path=os.path.join(ROOT,'shot_crop.png'))
        for (w,h,k,kit) in [(29,29,12,'221'),(52,52,20,'72'),(26,26,8,'24')]:
            await pg.fill('#cw',str(w)); await pg.fill('#ch',str(h)); await pg.dispatch_event('#ch','change')
            await pg.select_option('#kitSel',kit)
            await pg.evaluate(f"document.querySelector('#kColors').value={k};document.querySelector('#kColors').dispatchEvent(new Event('input'))")
            t0=asyncio.get_event_loop().time()
            await pg.click('#genBtn'); await pg.wait_for_selector('#result', state='visible', timeout=60000)
            await pg.wait_for_function("document.querySelector('#genBtn').textContent==='生成图纸'")
            dt=asyncio.get_event_loop().time()-t0
            spec=await pg.text_content('#rSpec'); cols=await pg.text_content('#rColors')
            codes=await pg.eval_on_selector_all('#legend b','els=>els.map(e=>e.textContent)')
            print(f'{w}x{h} k={k} kit={kit}: {dt:.1f}s | {spec} | {cols} | {codes[:12]}')
            await pg.screenshot(path=os.path.join(ROOT,f'shot_{w}_{kit}.png'), full_page=True)
            # download png
            async with pg.expect_download() as dl: await pg.click('#dlBtn')
            d=await dl.value; await d.save_as(os.path.join(ROOT,f'out_{w}_{kit}.png'))
        async with pg.expect_download() as dl: await pg.click('#dlListBtn')
        d=await dl.value; await d.save_as(os.path.join(ROOT,'out_list.txt'))
        print('errors:',errs)
        await b.close()
asyncio.run(main())
