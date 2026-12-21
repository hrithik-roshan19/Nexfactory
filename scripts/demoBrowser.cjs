const { chromium } = require('playwright');
const assert = require('node:assert/strict');
(async () => {
  const browser = await chromium.launch({ channel:'chrome', headless:true });
  try {
    const page = await browser.newPage({viewport:{width:1390,height:920}});
    page.setDefaultTimeout(12000);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*', async route => {
      const url=new URL(route.request().url());
      if(url.origin==='https://demo.example'){
        const file='dist'+(url.pathname==='/'?'/index.html':url.pathname);
        return route.fulfill({path:file});
      }
      if(url.origin==='https://api.example'){
        const req=route.request();
        const response=await route.fetch({url:'http://127.0.0.1:17500'+url.pathname,
          headers:{ ...req.headers(), origin:'https://demo.example' }});
        return route.fulfill({response});
      }
      return route.abort();
    });
    const button=text=>page.getByRole('button',{name:text,exact:true}).first();
    const visible=text=>page.getByText(text,{exact:false}).first().waitFor({state:'visible'});
    async function write(name){
      await button(name).click();
      await page.locator('dialog input').fill(process.env.OPERATOR_TOKEN);
      await button('Authorize').click();
      await button('Run simulation').waitFor();
      await page.waitForFunction(()=>[...document.querySelectorAll('button')].some(b=>b.innerText==='Run simulation'&&!b.disabled));
    }
    try {
      await page.goto('https://demo.example');
      await visible('Demonstration Mode');
      await page.getByLabel('Motor',{exact:true}).selectOption('DEMO-02');
      for(const [scenario,status] of [['normal','Normal'],['vibration','Warning'],['combined','Critical']]) {
        await page.getByLabel('Scenario',{exact:true}).selectOption(scenario);
        await write('Run simulation');
        await visible('· '+status);
        await visible('Anomaly score');
        console.log('Browser confirmed',status);
      }
      await visible('Insufficient history');
      await write('Create task');
      await write('Create work order');
      await write('Schedule');
      await write('Start work');
      await write('Complete work');
      await visible('COMPLETED');
      await page.reload();
      await visible('COMPLETED');
      await page.getByText('IMS Risk Analysis',{exact:true}).first().click();
      await visible('Local research only');
      await button('Open simulator').click();
      await page.setViewportSize({width:390,height:844});
      await visible('Run simulation');
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      assert.deepEqual(errors,[]);
      console.log('Browser workflow completed, persisted on reload, IMS notice and mobile width OK');
    } catch(e) {
      console.log((await page.locator('body').innerText()).slice(-1350),errors);
      throw e;
    }
  } finally { await browser.close(); }
})().catch(e=>{console.error(e.message.split('Call log')[0]);process.exitCode=1});
