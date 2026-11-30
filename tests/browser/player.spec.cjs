const { test, expect } = require('@playwright/test');
const fs = require('node:fs/promises');
const path = require('node:path');
const listedStudyCount = ['nov12-ordinary-seeds', 'nov11', 'g29']
  .reduce((total, collection) => total + require(`../../studies/${collection}/manifest.json`).recordings.length, 0);

function expectMatchingWavs(first, second, label) {
  expect(second.length).toBe(first.length);
  expect(second.subarray(0, 44).equals(first.subarray(0, 44))).toBe(true);
  let maxDifference = 0, differenceEnergy = 0, signalEnergy = 0, changed = 0;
  for (let offset = 44; offset < first.length; offset += 2) {
    const a = first.readInt16LE(offset), b = second.readInt16LE(offset), delta = a - b;
    maxDifference = Math.max(maxDifference, Math.abs(delta));
    differenceEnergy += delta * delta; signalEnergy += a * a;
    if (delta) changed++;
  }
  const relativeError = Math.sqrt(differenceEnergy / signalEnergy);
  console.log(label, { maxDifference, relativeError, changed });
  // Native floating-point DSP can round differently at the final PCM conversion.
  expect(maxDifference).toBeLessThanOrEqual(2);
  expect(relativeError).toBeLessThan(0.0001);
}


test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    crypto.getRandomValues = array => { array.fill(12345); if(array.length>1)array[0]=0; return array; };
    window.audioProbe = { contexts: [], workers: 0, recorders: [], edges: [] };
    const connect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function(destination, ...args) {
      window.audioProbe.edges.push({ source: this, destination });
      return connect.call(this, destination, ...args);
    };
    const OriginalContext = window.AudioContext;
    window.AudioContext = new Proxy(OriginalContext, {
      construct(Target, args) {
        const ctx = new Target(...args);
        window.audioProbe.contexts.push(ctx);
        return ctx;
      }
    });
    const OriginalWorker = window.Worker;
    window.Worker = new Proxy(OriginalWorker, {
      construct(Target, args) {
        window.audioProbe.workers++;
        return new Target(...args);
      }
    });
    if (window.MediaRecorder) window.MediaRecorder = new Proxy(window.MediaRecorder, {
      construct(Target, args) {
        const recorder = new Target(...args);
        window.audioProbe.recorders.push(recorder);
        return recorder;
      }
    });
  });
});

test('a blocked pop-up opens the player in the current tab', async ({ page }) => {
  await page.addInitScript(() => { window.open = () => null; });
  await page.goto('/index.html');
  await page.locator('#launchPlayer').click();
  await expect(page).toHaveURL(/\/player\.html$/);
  await expect(page.locator('#playNow')).toBeVisible();
});

test('reopening the desktop player preserves playback and the last performance', async ({ page }) => {
  await page.goto('/index.html');
  const opened = page.waitForEvent('popup');
  await page.locator('#launchPlayer').click();
  const player = await opened;
  await expect(player.locator('#playNow')).toBeVisible();
  await expect(page).toHaveURL(/\/index\.html$/);

  await player.locator('#playNow').click();
  await expect(player.locator('#playNow')).toHaveAttribute('aria-pressed', 'true');
  const status = await player.locator('#replayStatus').textContent();
  // Returning from a fresh landing page should also find the same player.
  await page.reload();
  await page.locator('#launchPlayer').click();
  await player.waitForLoadState('load');
  await expect(player.locator('#replayStatus')).toHaveText(status);
  await expect(player.locator('#playNow')).toHaveAttribute('aria-pressed', 'true');

  await player.locator('#stop').click();
  await page.locator('#launchPlayer').click();
  await player.waitForLoadState('load');
  await expect(player.locator('#replayLast')).toBeEnabled();
  await expect(player.locator('#exportWav')).toBeEnabled();
  expect(page.context().pages()).toHaveLength(2);

  await page.goto('/index.html?' + replayQuery);
  await page.locator('#launchPlayer').click();
  await expect(player).toHaveURL('/player.html?' + replayQuery);
  await expect(player.getByRole('button', { name: 'Play this performance' })).toBeVisible();

  await player.getByRole('button', { name: 'Start a new performance' }).click();
  await expect(player.locator('#replayStatus')).toHaveText(/^Playing seed /);
  const newStatus = await player.locator('#replayStatus').textContent();
  await page.goto('/index.html?utm_source=release');
  await page.locator('#launchPlayer').click();
  await expect(player.locator('#replayStatus')).toHaveText(newStatus);
  await expect(player.locator('#playNow')).toHaveAttribute('aria-pressed', 'true');

  await page.goto('/index.html?' + replayQuery);
  await page.locator('#launchPlayer').click();
  await expect(player.getByRole('button', { name: 'Play this performance' })).toBeVisible();
  await player.close();
});

const replayQuery = 'seed=03b38656&tone=200&length=short&engine=1&rate=44100';

test('the exact 0393ded7 saved Short Study and ordinary Short Play export the same audio', async ({ page }) => {
  test.setTimeout(120000);
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.goto('/player.html');
  // Compare both paths at the saved recording's rate, independent of the CI device default.
  await page.evaluate(()=>{
    window.AudioContext=new Proxy(window.AudioContext,{
      construct(Target,args){return new Target({...args[0],sampleRate:44100});}
    });
  });
  await page.locator('#revisit').evaluate(element=>{element.open=true;});
  await page.locator('#replayInput').fill('open-run-0393ded7-mviswtcb-g3-200hz-short-44100sr-1792628825406');
  await page.locator('#replayRun').click();
  await expect(page.locator('#tone')).toHaveValue('200');
  await expect(page.locator('#songDuration')).toHaveValue('short');
  await page.locator('#stop').click();
  const exportWav=async()=>{
    const downloading=page.waitForEvent('download');
    await page.locator('#exportWav').click();
    const download=await downloading;
    return {name:download.suggestedFilename(),wav:await fs.readFile(await download.path())};
  };
  const saved=await exportWav();
  expect(saved.name).toMatch(/-g3-200hz-short-44100sr-/);
  expect((saved.wav.length-44)/4).toBe(3773475);
  await page.evaluate(()=>{
    crypto.getRandomValues=words=>{
      if(words.length!==1)throw new Error('Short must retain its original seed format');
      words[0]=0x0393ded7;return words;
    };
  });
  await page.locator('#playNow').click();
  await expect(page.locator('#replayStatus')).toContainText('Playing seed 0393ded7');
  await page.locator('#stop').click();
  const ordinary=await exportWav();
  expect(ordinary.name).toMatch(/-g33-200hz-short-44100sr-/);
  expectMatchingWavs(saved.wav,ordinary.wav,'0393ded7 archived recipe versus ordinary Short');
  console.log('0393ded7 browser WAV SHA-256',require('node:crypto').createHash('sha256').update(saved.wav).digest('hex'));
  expect(errors).toEqual([]);
});

for (const [construction, melody, performance] of [[5,'08b0195e','3db9492e'],[5,'4850166b','697bb2c6'],[5,'ee4d8944','ee4d8944']]) {
  test(`ordinary Play draws and replays the complete seed ${construction}${melody}${performance}`,async({page})=>{
    const seed=String(construction)+melody+performance;
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.goto('/player.html');
    await page.locator('#songDuration').selectOption('long');
    await page.evaluate(({construction,melody,performance})=>{
      document.getElementById('tone').value='121';
      crypto.getRandomValues=words=>{if(words.length!==2)throw new Error('Long Play must draw two words');words.set([parseInt(melody,16),parseInt(performance,16)]);return words;};
      Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async()=>{throw new Error('clipboard denied');}}});
    },{construction,melody,performance});
    await page.locator('#playNow').click();
    await expect(page.locator('#replayStatus')).toContainText('Playing seed '+seed);
    await page.locator('#stop').click();
    await page.locator('#revisit').evaluate(el=>{el.open=true;});
    await page.locator('#copyReplay').click();
    const link=await page.locator('#replayLink').inputValue();
    expect(new URL(link).searchParams.get('seed')).toBe(seed);
    expect(new URL(link).searchParams.get('engine')).toBe('41');
    await page.locator('#songDuration').selectOption('short');
    await page.locator('#replayInput').fill(seed);
    await page.locator('#replayRun').click();
    await expect(page.locator('#playNow')).toHaveAttribute('aria-pressed','true');
    await expect(page.locator('#songDuration')).toHaveValue('long');
    await expect(page.locator('#tone')).toHaveValue('121');
    await expect(page.locator('#replayStatus')).toContainText(seed);
    expect(errors).toEqual([]);
  });
}

test('archived 28-note seed replays without appearing in ordinary Long generation',async({page})=>{
  const seed='208b0195e037586a8';
  await page.goto('/player.html');
  await page.locator('#revisit').evaluate(el=>{el.open=true;});
  await page.locator('#replayInput').fill(seed);
  await page.locator('#replayRun').click();
  await expect(page.locator('#replayStatus')).toContainText(seed);
  await expect(page.locator('#songDuration')).toHaveValue('long');
  await expect(page.locator('#playNow')).toHaveAttribute('aria-pressed','true');
  await page.locator('#stop').click();
});

for (const engine of ['35', '36', '37']) test(`complete theme pair recipe ${engine} starts and retains its replay settings`, async ({ page }) => {
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {configurable:true,value:{writeText:async()=>{throw new Error('clipboard denied');}}});
  });
  await page.goto(`/player.html?seed=1a1155f9&tone=121&length=long&engine=${engine}&rate=44100`);
  await expect(page.locator('#playNow')).toHaveAttribute('aria-pressed','false');
  await page.locator('#playNow').click();
  await expect(page.locator('#playNow')).toHaveAttribute('aria-pressed','true');
  await page.locator('#stop').click();
  await page.locator('#revisit').evaluate(element=>{element.open=true;});
  await page.locator('#copyReplay').click();
  const replay=new URL(await page.locator('#replayLink').inputValue());
  expect(replay.searchParams.get('engine')).toBe(engine);
  expect(replay.searchParams.get('seed')).toBe('1a1155f9');
  expect(replay.searchParams.get('tone')).toBe('121');
  expect(errors).toEqual([]);
});

test('new performances retain the current engine in replay links for each length', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async () => { throw new Error('clipboard denied'); } }
    });
  });
  await page.goto('/player.html');
  await expect(page.locator('#songDuration option')).toHaveCount(2);
  for (const [length, engine] of [['long', '41'], ['short', '33']]) {
    await page.locator('#songDuration').selectOption(length);
    await page.locator('#playNow').click();
    await expect(page.locator('#playNow')).toHaveAttribute('aria-pressed', 'true');
    await page.locator('#stop').click();
    await page.locator('#revisit').evaluate(element => { element.open = true; });
    await page.locator('#copyReplay').click();
    const input = page.locator('#replayLink');
    // Clipboard denial exposes the same link for manual copying.
    await expect(input).toBeVisible();
    const replay = await input.inputValue();
    expect(new URL(replay).searchParams.get('engine')).toBe(engine);
    expect(new URL(replay).searchParams.get('length')).toBe(length);
  }
});

test('saved Infinite preferences migrate and Infinite links remain silent', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('open_player_settings', JSON.stringify({tone:'121',songDuration:'infinite'})));
  await page.goto('/player.html?' + replayQuery.replace('length=short', 'length=infinite'));
  await expect(page.locator('#songDuration')).toHaveValue('short');
  await expect(page.locator('#songDuration option')).toHaveCount(2);
  await expect(page.locator('#replayStatus')).toContainText('short or long');
  expect(await page.evaluate(() => audioProbe.contexts.length)).toBe(0);
  await page.locator('#playNow').click();
  await expect(page.locator('#playNow')).toHaveAttribute('aria-pressed', 'true');
});

test('the Long-study link opens the shared player without autoplay', async ({ page }) => {
  await page.goto('/player.html');
  await page.locator('#revisit summary').click();
  await page.getByRole('link', { name: 'Explore Long studies' }).click();
  await expect(page).toHaveURL('/studies/');
  await expect(page.locator('#batchSeed option')).toHaveCount(listedStudyCount);
  expect(await page.evaluate(() => audioProbe.contexts.length)).toBe(0);
  await expect(page.locator('#playNow')).toBeVisible();
});

test('the current related study replays and shares its complete seed settings', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', {
    value: {writeText: async () => { throw new Error('clipboard denied'); }}
  }));
  await page.goto('/studies/');
  await page.locator('#batchSeed').selectOption('108b0195e037586a8');
  await page.locator('#playStudy').click();
  await expect(page.locator('#replayStatus')).toContainText('Replaying seed 108b0195e037586a8');
  await expect(page.locator('#tone')).toHaveValue('121');
  await page.locator('#stop').click();
  await page.locator('#copyReplay').click();
  const replay = new URL(await page.locator('#replayLink').inputValue());
  expect(replay.searchParams.get('seed')).toBe('108b0195e037586a8');
  expect(replay.searchParams.get('engine')).toBe('38');
  expect(replay.searchParams.get('length')).toBe('long');
  expect(replay.searchParams.get('rate')).toBe('44100');
});

test('the refined 08b0195e opening variation retains its replay recipe in the browser', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', {
    value: {writeText: async () => { throw new Error('clipboard denied'); }}
  }));
  await page.goto('/player.html?seed=3460e991&tone=121&length=long&engine=33&base=32&rate=44100');
  await page.getByRole('button', {name: 'Play this performance', exact: true}).click();
  await expect(page.locator('#replayStatus')).toContainText('Replaying seed 3460e991');
  await page.locator('#stop').click();
  await page.locator('#copyReplay').click();
  const replay = new URL(await page.locator('#replayLink').inputValue());
  expect(replay.searchParams.get('engine')).toBe('33');
  expect(replay.searchParams.get('base')).toBe('32');
  expect(replay.searchParams.get('tone')).toBe('121');
  expect(replay.searchParams.get('length')).toBe('long');
});

test('the pitch-only variation retains the child tempo recipe in the browser', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', {
    value: {writeText: async () => { throw new Error('clipboard denied'); }}
  }));
  await page.goto('/player.html?seed=3460e991&tone=121&length=long&engine=33&base=34&rate=44100');
  await page.getByRole('button', {name: 'Play this performance', exact: true}).click();
  await expect(page.locator('#replayStatus')).toContainText('Replaying seed 3460e991');
  await page.locator('#stop').click();
  await page.locator('#copyReplay').click();
  const replay = new URL(await page.locator('#replayLink').inputValue());
  expect(replay.searchParams.get('engine')).toBe('33');
  expect(replay.searchParams.get('base')).toBe('34');
  expect(replay.searchParams.get('tone')).toBe('121');
  expect(replay.searchParams.get('length')).toBe('long');
});

test('a shared performance has clear narrow-screen controls and a separate new-performance action', async ({ page }) => {
  await page.setViewportSize({width: 320, height: 568});
  await page.goto('/player.html?' + replayQuery);
  const play = page.getByRole('button', {name: 'Play this performance', exact: true});
  await expect(play).toBeVisible();
  const bounds = await play.evaluate(button => ({width: button.clientWidth, height: button.clientHeight,
    bottom: button.getBoundingClientRect().bottom,
    fits: button.scrollWidth <= button.clientWidth}));
  expect(bounds.width).toBeGreaterThanOrEqual(44);
  expect(bounds.height).toBeGreaterThanOrEqual(44);
  expect(bounds.fits).toBe(true);
  expect(bounds.bottom).toBeLessThanOrEqual(568);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  expect(await page.evaluate(() => audioProbe.contexts.length)).toBe(0);
  await page.getByRole('button', {name: 'Start a new performance', exact: true}).click();
  await expect(page.locator('#replayStatus')).toContainText('Playing seed 00003039');
  await expect(page.locator('#newPerformance')).toBeHidden();
  await expect(page.locator('#playNow')).toHaveText('Play');
});

test('study playback shares the main WAV worker and creates canonical replay links', async ({ page }) => {
  test.setTimeout(120000);
  const errors = [], workers = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('worker', worker => workers.push(worker.url()));
  await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', {
    value: {writeText: async () => { throw new Error('clipboard denied'); }}
  }));
  await page.goto('/studies/');
  await page.locator('#batchSeed').selectOption('02643212');
  await page.locator('#playStudy').click();
  await expect(page.locator('#replayStatus')).toContainText('Replaying seed 02643212');
  await expect(page.locator('#tone')).toHaveValue('121');
  await page.locator('#stop').click();
  await page.locator('#copyReplay').click();
  let replay = new URL(await page.locator('#replayLink').inputValue());
  expect(replay.pathname).toBe('/player.html');
  expect(replay.searchParams.get('seed')).toBe('02643212');
  await page.locator('#playShortStudy').click();
  await expect(page.locator('#replayStatus')).toContainText('Replaying seed 0393ded7');
  await expect(page.locator('#tone')).toHaveValue('200');
  await page.locator('#stop').click();
  const downloading = page.waitForEvent('download');
  await page.locator('#exportWav').click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(/-g3-200hz-short-44100sr-/);
  const wav = await fs.readFile(await download.path());
  expect(wav.readUInt32LE(24)).toBe(44100);
  expect((wav.length - 44) / 4).toBe(3773475);
  expect(workers.map(url => new URL(url).pathname)).toEqual(['/wav-worker.js']);
  expect(errors).toEqual([]);
  await page.getByRole('link', {name: 'Return to Open'}).click();
  await expect(page).toHaveURL('/player.html');
});

test('previous study URLs preserve shared performances when redirecting', async ({ page }) => {
  const old = '/studies/g29/deliverables/Open-g29-Sixteen-New-Studies.html';
  await page.goto(old + '?' + replayQuery);
  await expect(page).toHaveURL('/player.html?' + replayQuery);
  await page.getByRole('button', {name: 'Play this performance', exact: true}).click();
  await expect(page.locator('#replayStatus')).toContainText('Replaying seed 03b38656');
  await page.goto(old);
  await expect(page).toHaveURL('/studies/index.html');
  await expect(page.locator('#batchSeed option')).toHaveCount(listedStudyCount);
});

test('replay links survive the launcher and the primary button plays the shared performance', async ({ page }) => {
  await page.addInitScript(() => { window.open = () => null; });
  await page.goto('/index.html?' + replayQuery);
  await page.locator('#launchPlayer').click();
  await expect(page).toHaveURL('/player.html?' + replayQuery);
  await expect(page.locator('#revisit')).toHaveAttribute('open', '');
  await expect(page.locator('#tone')).toHaveValue('200');
  await expect(page.locator('#songDuration')).toHaveValue('short');
  expect(await page.evaluate(() => audioProbe.contexts.length)).toBe(0);
  await expect(page.locator('#exportWav')).toBeDisabled();
  await expect(page.locator('#replayLast')).toBeDisabled();
  await expect(page.locator('#replayRun')).toHaveText('Load & play');
  await page.getByRole('button', { name: 'Play this performance', exact: true }).click();
  await expect(page.locator('#replayStatus')).toContainText('Replaying seed 03b38656');
  await expect(page.locator('#exportWav')).toBeEnabled();
  await page.locator('#stop').click();
  await page.locator('#playNow').click();
  await expect(page.locator('#replayStatus')).toContainText('Playing seed 00003039');
});

test('one-click Replay restores the latest settings and clears on reload', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('/player.html?' + replayQuery.replace('tone=200', 'tone=121'));
  const replay = page.getByRole('button', { name: 'Replay', exact: true });
  await expect(page.locator('#replayLast')).toBeDisabled();
  await expect(page.locator('#replayLast')).toBeHidden();
  await page.getByRole('button', { name: 'Load & play', exact: true }).click();
  await expect(replay).toBeEnabled();
  await page.locator('#stop').click();
  await page.locator('#tone').focus();
  await page.keyboard.press('End');
  await page.locator('#songDuration').selectOption('long');
  await page.locator('#replayInput').fill('invalid input should not affect Replay');
  await page.locator('#revisit summary').click();
  // Use keyboard navigation: programmatic focus after a pointer click does
  // not consistently activate :focus-visible across browser versions.
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Shift+Tab');
  await expect(replay).toBeFocused();
  await expect(replay).toHaveCSS('outline-style', 'solid');
  await page.keyboard.press('Enter');
  await expect(page.locator('#replayStatus')).toContainText('Replaying seed 03b38656');
  await expect(page.locator('#tone')).toHaveValue('121');
  await expect(page.locator('#hzReadout')).toHaveText('121');
  await expect(page.locator('#toneDial')).toHaveCSS('--tone-angle', '-102deg');
  await expect(page.locator('#songDuration')).toHaveValue('short');
  await expect(page.locator('#playNow')).toHaveAttribute('aria-pressed', 'true');
  await replay.click();
  await expect(page.locator('#playNow')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#replayStatus')).toContainText('Replaying seed 03b38656');
  const dimensions = await page.locator('.form-actions button:visible').evaluateAll(buttons =>
    buttons.map(button => ({ width: button.getBoundingClientRect().width,
      height: button.getBoundingClientRect().height, fits: button.scrollWidth <= button.clientWidth })));
  expect(dimensions).toHaveLength(3);
  expect(dimensions.every(d => d.width >= 44 && d.height >= 44 && d.fits)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await page.locator('#playNow').click();
  await expect(page.locator('#replayStatus')).toContainText('Playing seed 00003039');
  await replay.click();
  await expect(page.locator('#replayStatus')).toContainText('Replaying seed 00003039');
  await page.reload();
  await expect(page.locator('#replayLast')).toBeDisabled();
  await expect(page.locator('#replayLast')).toBeHidden();
});

test('invalid replay links stay silent and the Revisit panel fits a narrow viewport', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('/player.html?' + replayQuery.replace('engine=1', 'engine=2'));
  await expect(page.locator('#replayStatus')).toContainText('saved performance is not supported');
  await page.locator('#replayRun').click();
  expect(await page.evaluate(() => audioProbe.contexts.length)).toBe(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await page.locator('#replayInput').fill('03b38656');
  await page.locator('#replayInput').press('Enter');
  await expect(page.locator('#playNow')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#replayStatus')).toContainText('a seed or older filename may omit the original settings');
});

test('mobile playback survives focus changes within the page and stops on window blur', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', { value: 'iPhone' }));
  await page.goto('/player.html');
  const play = page.locator('#playNow');
  await play.click();
  await expect(play).toHaveAttribute('aria-pressed', 'true');
  await play.focus();
  await page.locator('#revisit summary').focus();
  await expect(play).toHaveAttribute('aria-pressed', 'true');
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await expect(play).toHaveAttribute('aria-pressed', 'false');
});

test('clipboard denial exposes a selectable replay link after Stop', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true,
      value: { writeText: async () => { throw new Error('Clipboard unavailable'); } } });
  });
  await page.goto('/player.html?' + replayQuery);
  await page.locator('#replayRun').click();
  await expect(page.locator('#playNow')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#stop').click();
  await page.locator('#songDuration').selectOption('long');
  await page.locator('#copyReplay').click();
  await expect(page.locator('#replayLink')).toBeVisible();
  const value = await page.locator('#replayLink').inputValue();
  const url = new URL(value);
  expect(url.searchParams.get('seed')).toBe('03b38656');
  expect(url.searchParams.get('length')).toBe('short');
  expect(url.searchParams.get('rate')).toBe('44100');
  await expect(page.locator('#replayLink')).toBeFocused();
});

for (const [engine, base] of [['1', ''], ['3', ''], ['33', '21']]) test(`engine ${engine}${base ? ' based on ' + base : ''} filename recreates the same native WAV after reloading`, async ({ page }) => {
  test.setTimeout(120000);
  await page.goto('/player.html?' + replayQuery.replace('engine=1', `engine=${engine}`) + (base ? `&base=${base}` : ''));
  await page.locator('#replayRun').click();
  await expect(page.locator('#playNow')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#stop').click();
  const firstDownload = page.waitForEvent('download');
  await page.locator('#exportWav').click();
  const first = await firstDownload;
  const filename = first.suggestedFilename();
  expect(filename).toMatch(new RegExp(`^open-run-03b38656-[a-z0-9]+-g${engine}${base ? '-b' + base : ''}-200hz-short-44100sr-\\d+\\.wav$`));
  const original = await fs.readFile(await first.path());
  await page.goto('/player.html');
  await page.locator('#revisit summary').click();
  await page.locator('#replayInput').fill(filename);
  await page.locator('#replayRun').click();
  await expect(page.locator('#playNow')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#stop').click();
  const secondDownload = page.waitForEvent('download');
  await page.locator('#exportWav').click();
  const second = await secondDownload;
  const recreated = await fs.readFile(await second.path());
  expect(second.suggestedFilename()).not.toBe(filename);
  expectMatchingWavs(original, recreated, 'Replay WAV comparison');
});

test('the tone dial has visible keyboard focus and native keyboard adjustment', async ({ page }) => {
  await page.goto('/player.html');
  await page.locator('#songDuration').focus();
  await page.keyboard.press('Tab');
  await expect(page.locator('#tone')).toBeFocused();
  await expect(page.locator('.tone-dial-face')).toHaveCSS('outline-style', 'solid');
  await expect(page.locator('.tone-dial-face')).toHaveCSS('outline-width', '3px');
  await page.keyboard.press('ArrowUp');
  await expect(page.locator('#tone')).toHaveValue('111');
  await expect(page.locator('#hzReadout')).toHaveText('111');
  await expect(page.locator('#tone')).toHaveAttribute('aria-valuetext', '111 hertz');
  await page.keyboard.press('End');
  await expect(page.locator('#tone')).toHaveValue('200');
  await page.keyboard.press('Home');
  await expect(page.locator('#tone')).toHaveValue('110');
});

test('dial pointer dragging preserves its value on press and persists after release', async ({ page }) => {
  await page.goto('/player.html');
  const box = await page.locator('#tone').boundingBox();
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await expect(page.locator('#tone')).toHaveValue('110');
  await page.mouse.move(x, y - 40, { steps: 5 });
  await expect(page.locator('#tone')).toHaveValue('130');
  await page.mouse.up();
  await expect(page.locator('#hzReadout')).toHaveText('130');
  await page.reload();
  await expect(page.locator('#tone')).toHaveValue('130');
  await expect(page.locator('#toneDial')).toHaveCSS('--tone-angle', '-75deg');
});

test('dial touch target and lower divider fit a narrow mobile viewport', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('/player.html');
  await expect(page.locator('#tone')).toHaveCSS('touch-action', 'none');
  const dial = await page.locator('#tone').boundingBox();
  expect(dial.width).toBe(88);
  expect(dial.height).toBe(88);
  const dimensions = await page.evaluate(() => ({
    page: document.documentElement.scrollWidth, viewport: innerWidth,
    title: document.getElementById('playerTitle').getBoundingClientRect().width,
    footer: document.getElementById('credits').getBoundingClientRect().width
  }));
  expect(dimensions.page).toBe(dimensions.viewport);
  expect(dimensions.footer).toBe(dimensions.title);
  await expect(page.locator('#credits')).toHaveCSS('border-top-width', '1px');
  await page.locator('#playNow').click();
  await expect(page.locator('#tone')).toBeDisabled();
  await expect(page.locator('#songDuration')).toBeDisabled();
  await expect(page.locator('#songDuration')).toHaveCSS('opacity', '0.45');
  await expect(page.locator('#tone')).toHaveCSS('touch-action', 'auto');
  await page.locator('#stop').click();
  await expect(page.locator('#tone')).toBeEnabled();
  await expect(page.locator('#songDuration')).toBeEnabled();
  await expect(page.locator('#songDuration')).toHaveCSS('opacity', '1');
  await page.locator('#songDuration').selectOption('long');
  await expect(page.locator('#songDuration')).toHaveValue('long');
});

test('native audio and recording survive immediate Stop → Play', async ({ page }) => {
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto('/player.html');
  await page.locator('#playNow').click();
  await expect(page.locator('#playNow'), await page.locator('#playerStatus').textContent()).toHaveAttribute('aria-pressed', 'true');
  await page.evaluate(() => {
    document.getElementById('stop').click();
    document.getElementById('playNow').click();
  });
  await page.waitForFunction(() => audioProbe.contexts[0].currentTime > 0.3);
  await expect(page.locator('audio')).toHaveCount(0);
  expect(await page.evaluate(() => {
    audioProbe.recordingStream = audioProbe.edges
      .filter(edge => edge.destination instanceof MediaStreamAudioDestinationNode)
      .at(-1).destination.stream;
    return audioProbe.recordingStream.active;
  })).toBe(true);
  await page.keyboard.press('Shift+R');
  await expect(page.locator('#playerStatus')).toHaveText('Recording started');
  expect(await page.evaluate(() => audioProbe.recorders[0].stream === audioProbe.recordingStream)).toBe(true);
  const recordingStartedAt = await page.evaluate(() => audioProbe.contexts[0].currentTime);
  await page.waitForFunction(start => audioProbe.contexts[0].currentTime > start + 1, recordingStartedAt);
  const downloading = page.waitForEvent('download');
  await page.keyboard.press('Shift+R');
  const download = await downloading;
  const mime = await page.evaluate(() => audioProbe.recorders[0].mimeType);
  const extension = mime.includes('ogg') ? 'ogg' : mime.includes('mp4') ? 'm4a' : 'webm';
  expect(download.suggestedFilename().endsWith('.' + extension)).toBe(true);
  const recorded = await fs.readFile(await download.path());
  expect(recorded.length).toBeGreaterThan(1000);
  // Decode the actual recording to verify there is sound, not just valid metadata.
  const peak = await page.evaluate(async bytes => {
    const decoded = await audioProbe.contexts[0].decodeAudioData(Uint8Array.from(bytes).buffer);
    let max = 0;
    for (const value of decoded.getChannelData(0)) max = Math.max(max, Math.abs(value));
    return max;
  }, Array.from(recorded));
  expect(peak).toBeGreaterThan(0.0001);
  await page.locator('#stop').click();
  await page.waitForFunction(() => audioProbe.recordingStream.getTracks().every(track => track.readyState === 'ended'));
  expect(errors).toEqual([]);
});

test('real WAV rendering and worker encoding allow playback interaction', async ({ page }) => {
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  // Slow worker acknowledgements to exercise interaction during encoding reliably.
  // All DSP, PCM conversion, transfers, and the resulting download remain native.
  const worker = await fs.readFile(path.join(__dirname, '../../wav-worker.js'), 'utf8');
  await page.route('**/wav-worker.js?v=1.0.0', route => route.fulfill({
    contentType: 'text/javascript',
    body: `const send = self.postMessage.bind(self);
      self.postMessage = data => data.type === 'ready' ? setTimeout(() => send(data), 10) : send(data);\n${worker}`
  }));
  await page.goto('/player.html');
  await page.locator('#playNow').click();
  await expect(page.locator('#playNow')).toHaveAttribute('aria-pressed', 'true');
  const expectedRate = await page.evaluate(() => audioProbe.contexts[0].sampleRate);
  const downloading = page.waitForEvent('download');
  await page.keyboard.press('Shift+E');
  await page.waitForFunction(() => audioProbe.workers === 1);
  await page.evaluate(() => {
    document.getElementById('stop').click();
    document.getElementById('playNow').click();
  });
  await expect(page.locator('#playNow')).toHaveAttribute('aria-pressed', 'true');
  const download = await downloading;
  const wav = await fs.readFile(await download.path());
  expect(download.suggestedFilename()).toMatch(/\.wav$/);
  expect(wav.toString('ascii', 0, 4)).toBe('RIFF');
  expect(wav.toString('ascii', 8, 12)).toBe('WAVE');
  expect(wav.readUInt16LE(22)).toBe(2);
  expect(wav.readUInt32LE(24)).toBe(expectedRate);
  expect(wav.readUInt16LE(34)).toBe(16);
  // The live ending resolves after the selected duration, followed by its full tail.
  const duration = (wav.length - 44) / (expectedRate * 2 * 2);
  expect(duration).toBeGreaterThan(60);
  expect(duration).toBeLessThan(200);
  let tailPeak = 0;
  for (let offset = wav.length - Math.floor(expectedRate / 10) * 4; offset < wav.length; offset += 2)
    tailPeak = Math.max(tailPeak, Math.abs(wav.readInt16LE(offset)));
  expect(tailPeak).toBeLessThanOrEqual(2);
  expect(wav.readUInt32LE(40)).toBe(wav.length - 44);
  expect(wav.subarray(44).some(value => value !== 0)).toBe(true);
  expect(await page.evaluate(() => audioProbe.edges
    .filter(edge => edge.destination instanceof MediaStreamAudioDestinationNode)
    .at(-1).destination.stream.active)).toBe(true);
  await expect(page.locator('audio')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('one direct output shares the live mix with a recording stream without an audio element', async ({ page }) => {
  await page.goto('/player.html');
  await page.locator('#playNow').click();
  await expect(page.locator('#playNow')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('audio')).toHaveCount(0);
  const routing = await page.evaluate(() => {
    const ctx = audioProbe.contexts[0];
    const direct = audioProbe.edges.filter(edge => edge.destination === ctx.destination);
    const capture = audioProbe.edges.filter(edge => edge.destination instanceof MediaStreamAudioDestinationNode);
    const stream = capture[0].destination.stream;
    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    source.connect(analyser);
    audioProbe.mixProbe = { stream, source, analyser };
    return {
      directOutputs: direct.length, recordingOutputs: capture.length,
      sharedMix: direct.length === 1 && capture.length === 1 && direct[0].source === capture[0].source,
      active: stream.active, tracks: stream.getAudioTracks().length
    };
  });
  expect(routing).toEqual({ directOutputs: 1, recordingOutputs: 1, sharedMix: true, active: true, tracks: 1 });
  await expect.poll(() => page.evaluate(() => {
    const analyser = audioProbe.mixProbe.analyser;
    const samples = new Float32Array(analyser.fftSize);
    analyser.getFloatTimeDomainData(samples);
    return samples.some(sample => Math.abs(sample) > 0.0001);
  })).toBe(true);
  await page.evaluate(() => {
    audioProbe.mixProbe.source.disconnect();
    audioProbe.mixProbe.analyser.disconnect();
  });
  await page.locator('#stop').click();
  await page.waitForFunction(() => audioProbe.mixProbe.stream.getTracks().every(track => track.readyState === 'ended'));
});


test('reloading the script disposes the old instance and binds controls once', async ({ page }) => {
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto('/player.html');
  await page.locator('#playNow').click();
  await expect(page.locator('#playNow')).toHaveAttribute('aria-pressed', 'true');
  await page.evaluate(() => {
    audioProbe.initialRecordingStream = audioProbe.edges
      .find(edge => edge.destination instanceof MediaStreamAudioDestinationNode).destination.stream;
  });
  await page.addScriptTag({ url: '/player.js?reload=1' });
  await page.addScriptTag({ url: '/player.js?reload=2' });
  await expect.poll(() => page.evaluate(() => audioProbe.contexts[0].state)).toBe('closed');
  expect(await page.evaluate(() => audioProbe.initialRecordingStream.getTracks().every(track => track.readyState === 'ended'))).toBe(true);
  await page.locator('#playNow').click();
  await expect(page.locator('#playNow')).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => audioProbe.contexts.length)).toBe(2);
  await expect(page.locator('audio')).toHaveCount(0);
  await page.keyboard.press('Shift+R');
  await expect(page.locator('#playerStatus')).toHaveText('Recording started');
  expect(await page.evaluate(() => audioProbe.recorders.length)).toBe(1);
  expect(await page.evaluate(() => {
    const stream = audioProbe.edges
      .filter(edge => edge.destination instanceof MediaStreamAudioDestinationNode)
      .at(-1).destination.stream;
    return stream.active && audioProbe.recorders[0].stream === stream;
  })).toBe(true);
  await page.evaluate(() => window.__OPEN_PLAYER_KILL__());
  await expect.poll(() => page.evaluate(() => audioProbe.contexts[1].state)).toBe('closed');
  expect(await page.evaluate(() => audioProbe.recorders[0].stream.getTracks().every(track => track.readyState === 'ended'))).toBe(true);
  await expect(page.locator('audio')).toHaveCount(0);
  expect(errors).toEqual([]);
});


test('native note drift starts at the strike and moves stereo energy through its decay', async ({ page }) => {
  const source = await fs.readFile(path.join(__dirname, '../../player.js'), 'utf8');
  await page.route('**/player.js*', route => route.fulfill({ contentType: 'text/javascript',
    body: source.replace('  function teardownBusHard() {',
      '  window.testNoteDrift = createNoteDrift; window.testInitializeDrift = initializeNoteDrift; window.testDisposeDrift = disposeNoteDrift;\n  function teardownBusHard() {') }));
  await page.goto('/player.html');
  const result = await page.evaluate(async () => {
    const ctx = new OfflineAudioContext(2, 120 * 22050, 22050);
    const wetInput = ctx.createGain();
    window.testInitializeDrift(ctx, 2);
    const drift = window.testNoteDrift(ctx, ctx.destination, wetInput, 0, 120);
    const tone = ctx.createOscillator(); tone.frequency.value = 220;
    tone.connect(drift); tone.start(); tone.stop(120);
    const buffer = await ctx.startRendering(); window.testDisposeDrift(ctx);
    const left = buffer.getChannelData(0), right = buffer.getChannelData(1);
    const rms = (a, start, count) => Math.sqrt(a.slice(start, start + count).reduce((sum,x)=>sum+x*x,0)/count);
    const balances = [0, 15, 30, 60, 90].map(t => {
      const l = rms(left, t*22050, 2205), r = rms(right, t*22050, 2205);
      return (r-l)/(r+l);
    });
    return { center: rms(left, 0, 2205), balances };
  });
  expect(result.center).toBeGreaterThan(0.69);
  expect(result.center).toBeLessThan(0.72);
  expect(Math.abs(result.balances[0])).toBeLessThan(0.005);
  expect(Math.max(...result.balances) - Math.min(...result.balances)).toBeGreaterThan(0.02);
  expect(result.balances.every(x => Math.abs(x) < 0.2)).toBe(true);
});

test('repeated native WAV exports preserve the performance after Stop and control changes', async ({ page }) => {
  test.setTimeout(120000);
  await page.goto('/player.html');
  await page.locator('#playNow').click();
  await expect(page.locator('#playNow')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#playNow').focus();
  let downloading = page.waitForEvent('download');
  await page.keyboard.press('Shift+E');
  const first = await fs.readFile(await (await downloading).path());
  await expect(page.locator('#playerStatus')).toHaveText('WAV downloaded');
  await page.locator('#stop').click();
  await page.locator('#songDuration').selectOption('long');
  await page.evaluate(() => {
    const tone = document.getElementById('tone'); tone.value = '200';
    tone.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.locator('#tone').focus();
  downloading = page.waitForEvent('download');
  await page.keyboard.press('Shift+E');
  const second = await fs.readFile(await (await downloading).path());
  expectMatchingWavs(first, second, 'Repeat WAV comparison');
});


