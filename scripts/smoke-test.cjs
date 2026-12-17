// 英语口语教练 · 前端冒烟测试（开发/CI 用，非运行时依赖）
// 用法：npm install 后 `node scripts/smoke-test.cjs`（或 `npm test`）
// 作用：用 jsdom 无头加载 index.html，验证页面初始化无运行时错误、
//       4 个 Tab（统计已并入今日页）、跟读弹层可开可关、录音→音素反馈流程不抛错、
//       日历/已学内容/数字目标/英文日期等新结构正确。
// 若本机未安装 jsdom 则优雅跳过（退出码 0），不影响普通使用。
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

function dataFile(rel) {
  const p = path.join(ROOT, rel);
  if (fs.existsSync(p)) return { ok: true, status: 200, json: async () => JSON.parse(fs.readFileSync(p, 'utf8')) };
  return { ok: false, status: 404, json: async () => { throw new Error('404 ' + rel); } };
}

// 模拟 SpeechRecognition：start() 后回传一个固定 final 文本再触发 onend
class MockSR {
  start() {
    setTimeout(() => {
      if (this._onresult) this._onresult({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript: 'i think this is a great day to practice speaking english today' } }] });
      if (this._onend) this._onend();
    }, 30);
  }
  stop() {} abort() {}
  set onresult(fn) { this._onresult = fn; }
  set onend(fn) { this._onend = fn; }
  set onerror(fn) { this._onerror = fn; }
}

function loadJSDOM() {
  try { const m = require('jsdom'); return m.JSDOM || m; } catch (e) {}
  const candidates = [
    'C:/Users/Admin/.workbuddy/binaries/node/versions/22.22.2-6/node_modules/@tencent/slidep/node_modules/jsdom',
  ];
  for (const p of candidates) { try { const m = require(p); return m.JSDOM || m; } catch (e) {} }
  return null;
}

const JSDOM = loadJSDOM();
if (!JSDOM) {
  console.log('⚠️ 未找到 jsdom，跳过冒烟测试（CI 会 `npm install` 后运行）。');
  process.exit(0);
}

const scriptErrors = [];
const consoleErrors = [];

const dom = new JSDOM(html, {
  url: 'http://localhost:4321/#/home',
  runScripts: 'dangerously',
  pretendToBeVisual: true,
  beforeParse(window) {
    window.fetch = (url) => {
      const rel = String(url).replace(/^https?:\/\/[^/]+\//, '');
      return Promise.resolve(dataFile(rel));
    };
    window.SpeechSynthesisUtterance = class { constructor(t) { this.text = t; } };
    window.speechSynthesis = { getVoices: () => [{ name: 'en-US', lang: 'en-US' }], speak() {}, cancel() {}, pause() {}, resume() {}, onvoiceschanged: null };
    window.SpeechRecognition = MockSR;
    window.webkitSpeechRecognition = MockSR;
    window.HTMLElement.prototype.scrollIntoView = function () {}; // jsdom 未实现
    window.addEventListener('error', (e) => scriptErrors.push(e.message || 'unknown'));
    const origErr = window.console.error;
    window.console.error = (...a) => { consoleErrors.push(a.map(String).join(' ')); origErr.apply(window.console, a); };
  }
});

const { window } = dom;
const { document } = window;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
function waitFor(fn, timeout = 6000, interval = 50) {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const t = setInterval(() => {
      let r; try { r = fn(); } catch (e) {}
      if (r) { clearInterval(t); resolve(r); }
      else if (Date.now() - start > timeout) { clearInterval(t); reject(new Error('timeout')); }
    }, interval);
  });
}

(async () => {
  const results = {};
  const errors = [];

  try {
    await waitFor(() => !document.querySelector('#view .loading') && document.querySelector('#headerDate').textContent.trim() !== '—');
  } catch (e) { errors.push('init timeout'); }

  results['headerDate'] = document.querySelector('#headerDate').textContent.trim();
  results['标题 Oral practice'] = (document.querySelector('.brand-title') || { textContent: '' }).textContent.trim() === 'Oral practice';
  results['英文日期时间'] = /\w{3}, \w{3} \d{1,2}, \d{4} · \d{1,2}:\d{2} (AM|PM)/.test(results['headerDate']);
  results['右上角头像按钮'] = document.querySelector('.head-user #avatarBtn') !== null;
  results['右上角用户ID可编辑'] = document.querySelector('#headUser #uidName') !== null;
  results['默认头像为图片'] = document.querySelector('#avatarBtn img[src="assets/avatar-default.png"]') !== null;
  results['默认ID为Charlie'] = document.querySelector('#uidName')?.textContent.trim() === 'Charlie';
  results['开始学习卡片'] = document.querySelector('#view .start-hero #btnStartLearn') !== null
    && /Today's Practice/.test(document.querySelector('#view .start-hero').textContent);
  results['开始学习进度按目标'] = /目标|已达标/.test((document.querySelector('#view .sh-meta') || { textContent: '' }).textContent);
  results['底部图标为4只不同小鸟'] = ['home','library','review','more'].every(n =>
    document.querySelector(`#tabbar .tab[data-r="${n}"] .ico img.ico-color[src="assets/tab-${n}.png"]`) !== null)
    && new Set(['home','library','review','more'].map(n =>
      document.querySelector(`#tabbar .tab[data-r="${n}"] .ico img.ico-color`)?.getAttribute('src'))).size === 4;
  results['底部图标含线条版与彩色版'] = ['home','library','review','more'].every(n =>
    document.querySelector(`#tabbar .tab[data-r="${n}"] .ico img.ico-line[src="assets/tab-${n}-line.png"]`) !== null
    && document.querySelector(`#tabbar .tab[data-r="${n}"] .ico img.ico-color`) !== null);
  const homeText = document.querySelector('#view').textContent;
  results['home 有「开始学习」'] = homeText.includes('开始学习');
  results['home 有「练习天数」'] = homeText.includes('练习天数') && document.querySelectorAll('#view .cal-grid .cal-day').length > 0;
  results['统计条含今日达标数量'] = document.querySelector('#view #todayPassedNum') !== null
    && homeText.includes('今日达标') && homeText.includes('累计达标');
  results['日历打卡图标已放大'] = /\.cal-day \.cd-logo\{width:19px;height:19px/.test(html)
    && /\.cal-legend img\{width:14px;height:14px/.test(html);
  results['连续打卡横幅存在'] = document.querySelector('#view #streakBanner .sb-flame') !== null
    && /连续 \d+ 天/.test((document.querySelector('#view #streakBanner .sb-num')||{textContent:''}).textContent);
  results['home 有「已学内容」'] = homeText.includes('已学内容') && document.querySelector('#view #btnLearned') !== null;
  results['home 有「今日短句」'] = homeText.includes('今日短句') && document.querySelector('#view #shortFold') && document.querySelector('#view #shortFoldBody') !== null;
  results['home 有「挑战长句」'] = homeText.includes('挑战长句') && document.querySelector('#view #longFold') && document.querySelector('#view #longFoldBody') !== null;
  results['短句长句默认折叠且可展开'] = [['#shortFold','#shortFoldBody'],['#longFold','#longFoldBody']].every(([ts,bs]) => {
    const t = document.querySelector('#view '+ts), b = document.querySelector('#view '+bs);
    if(!t || !b || b.classList.contains('open')) return false;
    t.click();
    const ok = b.classList.contains('open') && t.classList.contains('open')
      && t.getAttribute('aria-expanded') === 'true'
      && t.querySelector('.fold-hint-label').textContent === '收起';
    t.click();
    return ok && !b.classList.contains('open');
  });
  results['home 有「今日新词」'] = homeText.includes('今日新词');
  results['tabbar 按钮数'] = document.querySelectorAll('#tabbar .tab').length;
  results['home 句子卡片数'] = document.querySelectorAll('#view [data-open]').length;
  results['home 单词卡数'] = document.querySelectorAll('#view .word-card').length;
  results['今日新词卡带可爱图标'] = document.querySelectorAll('#view .word-card .wico').length === document.querySelectorAll('#view .word-card').length
    && window.eval('wordIcon("apple","n. 苹果")') === '🍎'
    && window.eval('wordIcon("the","art. 那")') === '📌';
  const hub = document.querySelector('#wordStudyHub');
  results['首页有显眼的单词学习中心'] = !!hub
    && !!document.querySelector('#btnWordToday') && !!document.querySelector('#btnWordHelp')
    && /单词学习/.test(hub.textContent) && /学了个学玩法/.test(hub.textContent)
    && hub.contains(document.querySelector('#matchEntry')) && hub.contains(document.querySelector('#stackEntry'));

  const go = (h) => { window.location.hash = h; window.dispatchEvent(new window.Event('hashchange')); };
  go('#/library'); await sleep(80);
  results['library 渲染(搜索框+chips)'] = document.querySelector('#libSearch') !== null && document.querySelectorAll('#libFilter .chip').length;
  results['library 列表非空'] = (document.querySelector('#libList') || { textContent: '' }).textContent.length > 0;

  go('#/review'); await sleep(80);
  results['review 渲染'] = document.querySelector('#view').textContent.length > 0;

  results['统计 tab 已移除'] = ![...document.querySelectorAll('#tabbar .tab')].some(b => b.dataset.r === 'stats');
  const homeHashGo = (h) => { window.location.hash = h; window.dispatchEvent(new window.Event('hashchange')); };
  homeHashGo('#/stats'); await sleep(50);
  results['stats 路由回退到今日'] = document.querySelector('#view .start-hero') !== null;

  go('#/more'); await sleep(80);
  results['more 有字幕导入区'] = document.querySelector('#subText') !== null && document.querySelector('#btnImportSub') !== null;
  results['设备使用说明双 tab'] = document.querySelectorAll('#helpSeg button').length === 2;
  results['设备说明默认折叠'] = document.querySelector('#helpFold') !== null
    && !document.querySelector('#helpFoldBody').classList.contains('open')
    && document.querySelector('#helpFold .fold-hint-label').textContent === '展开';
  try {
    document.querySelector('#helpFold').click(); await sleep(50);
    results['设备说明可展开'] = document.querySelector('#helpFoldBody').classList.contains('open')
      && document.querySelector('#helpFold').getAttribute('aria-expanded') === 'true'
      && document.querySelector('#helpFold .fold-hint-label').textContent === '收起';
    document.querySelector('#helpFold').click(); await sleep(50);
    results['设备说明可收起'] = !document.querySelector('#helpFoldBody').classList.contains('open');
  } catch (e) { results['设备说明可展开'] = false; errors.push('help fold: ' + e.message); }
  results['学习提醒设置区存在'] = document.querySelector('#segRemind') !== null
    && document.querySelector('#remindTime') !== null && document.querySelector('#btnNotify') !== null;
  results['提醒默认开启且时间21:00'] = document.querySelector('#segRemind button[data-v="1"]').classList.contains('on')
    && document.querySelector('#remindTime').value === '21:00';
  try {
    document.querySelector('#segRemind button[data-v="0"]').click(); await sleep(50);
    results['提醒可关闭'] = document.querySelector('#segRemind button[data-v="0"]').classList.contains('on');
    document.querySelector('#segRemind button[data-v="1"]').click(); await sleep(50);
    results['提醒可重新开启'] = document.querySelector('#segRemind button[data-v="1"]').classList.contains('on');
  } catch (e) { results['提醒可关闭'] = false; errors.push('remind toggle: ' + e.message); }
  results['夜间模式设置区存在'] = document.querySelector('#segTheme') !== null
    && document.querySelector('#segTheme button[data-v="0"]').classList.contains('on');
  try {
    document.querySelector('#segTheme button[data-v="1"]').click(); await sleep(50);
    results['夜间模式可开启'] = document.documentElement.classList.contains('dark')
      && document.querySelector('#segTheme button[data-v="1"]').classList.contains('on');
    document.querySelector('#segTheme button[data-v="0"]').click(); await sleep(50);
    results['夜间模式可关闭'] = !document.documentElement.classList.contains('dark');
  } catch (e) { results['夜间模式可开启'] = false; errors.push('theme toggle: ' + e.message); }
  results['主题配色有 5 套色块且默认绿选中'] = document.querySelectorAll('#themeSwatches .theme-swatch').length === 5
    && document.querySelector('#themeSwatches .theme-swatch[data-k="green"]').classList.contains('on');
  try {
    document.querySelector('#themeSwatches .theme-swatch[data-k="rose"]').click(); await sleep(50);
    results['主题可切换到粉色'] = document.documentElement.getAttribute('data-theme') === 'rose'
      && document.querySelector('#themeSwatches .theme-swatch[data-k="rose"]').classList.contains('on')
      && !document.querySelector('#themeSwatches .theme-swatch[data-k="green"]').classList.contains('on');
    document.querySelector('#themeSwatches .theme-swatch[data-k="blue"]').click(); await sleep(50);
    results['主题可切换到蓝色'] = document.documentElement.getAttribute('data-theme') === 'blue';
    document.querySelector('#themeSwatches .theme-swatch[data-k="green"]').click(); await sleep(50);
    results['主题可切回绿色'] = document.documentElement.getAttribute('data-theme') === 'green';
  } catch (e) { results['主题可切换到粉色'] = false; errors.push('theme color switch: ' + e.message); }
  results['朗读声音/音调设置存在'] = document.querySelector('#voiceSelect') !== null
    && document.querySelector('#btnVoiceTest') !== null && document.querySelector('#pitchRange') !== null
    && Number(document.querySelector('#pitchRange').value) === 1;
  results['人名发音修正入口已移除'] = document.querySelector('#nfFrom') === null
    && document.querySelector('#nameFixList') === null && !html.includes('NAME_FIX_BUILTIN');
  try {
    const fixed = window.eval('speechText("Hi GEORGE, how are you?")');
    results['全大写仍自动归一化'] = /George/.test(fixed) && !/GEORGE/.test(fixed);
    // 真实口语断句：只在句子边界切，句内逗号/分号/冒号保留不切断
    const sp = window.eval('splitForSpeech(\'Hi, I am fine. Thank you!\')');
    results['仅在句子边界断句'] = Array.isArray(sp) && sp.length === 2
      && sp[0] === 'Hi, I am fine.' && sp[1] === 'Thank you!';
    const commaKeep = window.eval('splitForSpeech(\'Could you say that again more slowly, please?\')');
    results['句内逗号不切断'] = Array.isArray(commaKeep) && commaKeep.length === 1
      && /,\s*please\?$/.test(commaKeep[0]);
    const semiKeep = window.eval('splitForSpeech(\'I am no bird; and no net ensnares me.\')');
    results['句内分号不切断'] = Array.isArray(semiKeep) && semiKeep.length === 1;
    const abbrKeep = window.eval('splitForSpeech(\'Dr. Smith is here. Welcome!\')');
    results['缩写不误判为句末'] = Array.isArray(abbrKeep) && abbrKeep.length === 2
      && abbrKeep[0] === 'Dr. Smith is here.';
  } catch (e) { results['全大写仍自动归一化'] = false; errors.push('speechText: ' + e.message); }
  try {
    const box = document.createElement('div');
    box.innerHTML = window.eval('wordSpans("Hi, Jorge!  Nice to meet you.")');
    const words = [...box.querySelectorAll('.wtok-click')];
    results['句子单词可点读且标点不送入发音'] = words.length === 6
      && words[0].getAttribute('data-say') === 'Hi'
      && words[1].getAttribute('data-say') === 'Jorge'
      && words.every(w => !/[,!.]/.test(w.getAttribute('data-say')));
    results['点词提示与高亮样式存在'] = html.includes('word-tap-tip') && html.includes('.wtok-click.speaking')
      && !!document.querySelector('#wordPop');
  } catch (e) { results['句子单词可点读且标点不送入发音'] = false; errors.push('wordSpans: ' + e.message); }
  try {
    const look = (w) => window.eval(`lookupWord(${JSON.stringify(w)})`);
    const l1 = look('look'), l2 = look('looking'), l3 = look("don't");
    results['内置词库可查中文释义'] = !!l1 && /看/.test(l1.entry.z || '') && !!l1.entry.i;
    results['词形还原可查释义'] = !!l2 && l2.base === 'look';
    results['缩写可查释义'] = !!l3 && (l3.expanded === 'do not' || /do not|不要/.test(l3.entry.z || ''));
    results['补充词表已加载'] = !!window.eval("DB.wordMap['meadow']") && !!window.eval("DB.wordMap['twinkled']");
  } catch (e) { results['内置词库可查中文释义'] = false; errors.push('lookupWord: ' + e.message); }
  try {
    const seg = document.querySelector('#segPatience');
    results['识别耐心度默认宽松'] = !!seg
      && seg.querySelector('button[data-v="slow"]').classList.contains('on')
      && window.eval('recogPatience()') === 'slow';
    results['连续识别避免停顿截断'] = /recog\.continuous\s*=\s*true/.test(html);
    const lim = (p) => window.eval(`(store.settings.recogPatience='${p}', recogLimitMs('one two three four five'))`);
    results['识别超时随耐心度延长'] = lim('normal') === 7500 && lim('slow') === 13000 && lim('slower') === 19500;
    seg.querySelector('button[data-v="slower"]').click(); await sleep(60);
    results['识别耐心度可切换'] = window.eval('recogPatience()') === 'slower'
      && document.querySelector('#segPatience button[data-v="slower"]').classList.contains('on');
    window.eval("store.settings.recogPatience='slow'; saveStore();");
  } catch (e) { results['识别耐心度默认宽松'] = false; errors.push('recog patience: ' + e.message); }
  try {
    const a = window.eval("alignWords('Now you see me. George thinks he will.', 'now you see me thinks he will')");
    const score = window.eval("scoreOf(alignWords('Now you see me. George thinks he will.', 'now you see me thinks he will'))");
    results['人名不计入正确率'] = a.ignoredCount === 1 && a.scoredCount === 7
      && a.matchCount === 7 && score === 100 && a.target.some(t => t.word === 'george' && t.state === 'ignore');
    const b = window.eval("alignWords('We hold these Rights and Happiness.', 'we hold these rights and happiness')");
    results['普通词不被误判为人名'] = b.ignoredCount === 0 && b.scoredCount === 6;
    const c = window.eval("alignWords('This is Charlie here.', 'this is here')");
    results['用户昵称按人名忽略'] = c.ignoredCount === 1 && c.scoredCount === 3
      && c.matchCount === 3 && c.extras.length === 0;
  } catch (e) { results['人名不计入正确率'] = false; errors.push('name scoring: ' + e.message); }
  try {
    const sel = document.querySelector('#voiceSelect');
    if (sel.options.length > 1) {
      sel.value = sel.options[1].value; sel.dispatchEvent(new window.Event('change')); await sleep(30);
      document.querySelector('#segAccent button[data-v="US"]').click(); await sleep(60);
      results['朗读声音选择可持久化'] = document.querySelector('#voiceSelect').value === sel.options[1].value;
      document.querySelector('#voiceSelect').value = '';
      document.querySelector('#voiceSelect').dispatchEvent(new window.Event('change'));
    } else {
      results['朗读声音选择可持久化'] = true; // jsdom 环境只有一个模拟声音
    }
  } catch (e) { results['朗读声音选择可持久化'] = false; errors.push('voice select: ' + e.message); }
  results['音源切换入口存在且默认系统语音'] = document.querySelectorAll('#segTtsSource button').length === 4
    && document.querySelector('#segTtsSource button[data-v="system"]').classList.contains('on')
    && document.querySelector('#voiceSelect') !== null
    && document.querySelector('#segTtsSource button[data-v="neural"]') !== null;
  try {
    document.querySelector('#segTtsSource button[data-v="neural"]').click(); await sleep(60);
    const tierSeg = document.querySelector('#segNeuralTier');
    results['神经语音包默认高音质Kokoro档'] = window.eval('neuralTier()') === 'hq'
      && !!tierSeg && tierSeg.querySelector('button[data-v="hq"]').classList.contains('on')
      && !!document.querySelector('#neuralVoice')
      && /约 82MB/.test(document.querySelector('#neuralStatus').textContent);
    results['神经语音包音源可切换'] = !!document.querySelector('#neuralStatus')
      && !!document.querySelector('#btnNeuralPrefetch') && !!document.querySelector('#btnNeuralTest')
      && document.querySelector('#voiceSelect') === null;
    const nv = document.querySelector('#neuralVoice');
    results['默认高音质档显示8音色'] = !!nv && nv.options.length >= 8;
    if (nv && nv.options.length > 2) {
      nv.value = nv.options[2].value; nv.dispatchEvent(new window.Event('change')); await sleep(30);
      results['神经音色可保存'] = /neuralVoice/.test(html) && nv.value === nv.options[2].value;
      nv.value = 'af_heart'; nv.dispatchEvent(new window.Event('change'));
    }
    // 切到轻量档：音色下拉消失，无残留
    tierSeg.querySelector('button[data-v="lite"]').click(); await sleep(60);
    results['可切轻量档且无音色残留'] = window.eval('neuralTier()') === 'lite'
      && document.querySelector('#neuralVoice') === null
      && /约 36MB/.test(document.querySelector('#neuralStatus').textContent);
    // 切回高音质档
    tierSeg.querySelector('button[data-v="hq"]').click(); await sleep(60);
    document.querySelector('#segTtsSource button[data-v="online"]').click(); await sleep(60);
    results['在线自然音可切换'] = document.querySelector('#segOnlineVoice') !== null
      && document.querySelector('#voiceSelect') === null
      && /fanyi\.baidu\.com\/gettts/.test(window.eval('ttsUrlFor("Hi Jorge.")'));
    document.querySelector('#segOnlinePreset button[data-v="youdao"]').click(); await sleep(60);
    results['在线服务可切换'] = document.querySelector('#segOnlinePreset button[data-v="youdao"]').classList.contains('on')
      && /dict\.youdao\.com/.test(window.eval('ttsUrlFor("Hi")'));
    document.querySelector('#segOnlinePreset button[data-v="baidu"]').click(); await sleep(60);
    document.querySelector('#segOnlineVoice button[data-v="1"]').click(); await sleep(60);
    results['在线音色可切换'] = document.querySelector('#segOnlineVoice button[data-v="1"]').classList.contains('on')
      && /spd=1/.test(window.eval('ttsUrlFor("Hi")'));
    document.querySelector('#segTtsSource button[data-v="custom"]').click(); await sleep(60);
    const cu = document.querySelector('#customTtsUrl');
    results['自定义音源输入框存在'] = !!cu && cu.type === 'url';
    cu.value = 'https://example.com/tts?voice=aria&text={text}';
    cu.dispatchEvent(new window.Event('change')); await sleep(30);
    results['自定义音源URL可保存并生成'] = window.eval('ttsUrlFor("Hello there")') === 'https://example.com/tts?voice=aria&text=Hello%20there';
    document.querySelector('#segTtsSource button[data-v="system"]').click(); await sleep(60);
    results['可切回系统语音'] = document.querySelector('#segTtsSource button[data-v="system"]').classList.contains('on')
      && document.querySelector('#voiceSelect') !== null;
  } catch (e) { results['在线自然音可切换'] = false; errors.push('tts source: ' + e.message); }
  results['本地识别开关与预下载按钮存在'] = document.querySelector('#segLocalAsr') !== null
    && document.querySelector('#asrStatus') !== null && document.querySelector('#btnAsrPrefetch') !== null;
  results['本地识别默认开启'] = document.querySelector('#segLocalAsr button[data-v="1"]').classList.contains('on');
  try {
    document.querySelector('#segLocalAsr button[data-v="0"]').click(); await sleep(50);
    results['本地识别可关闭'] = document.querySelector('#segLocalAsr button[data-v="0"]').classList.contains('on');
    document.querySelector('#segLocalAsr button[data-v="1"]').click(); await sleep(50);
    results['本地识别可重新开启'] = document.querySelector('#segLocalAsr button[data-v="1"]').classList.contains('on');
  } catch (e) { results['本地识别可关闭'] = false; errors.push('localAsr toggle: ' + e.message); }
  results['游戏音效开关存在且默认开启'] = document.querySelector('#segSfx') !== null
    && document.querySelector('#segSfx button[data-v="1"]').classList.contains('on')
    && window.eval('sfxOn()') === true;
  try {
    document.querySelector('#segSfx button[data-v="0"]').click(); await sleep(40);
    results['游戏音效可关闭'] = window.eval('store.settings.sfx') === false
      && document.querySelector('#segSfx button[data-v="0"]').classList.contains('on');
    document.querySelector('#segSfx button[data-v="1"]').click(); await sleep(40);
    results['游戏音效可重新开启'] = window.eval('sfxOn()') === true;
  } catch (e) { results['游戏音效可关闭'] = false; errors.push('sfx toggle: ' + e.message); }
  // 离线准备面板
  results['离线准备面板存在'] = !!document.querySelector('#offlineCard')
    && !!document.querySelector('#btnOfflinePrep')
    && !!document.querySelector('#ofWeb') && !!document.querySelector('#ofAsr') && !!document.querySelector('#ofTts')
    && /一键准备离线/.test(document.querySelector('#btnOfflinePrep').textContent);
  results['顶栏在线状态徽章存在'] = !!document.querySelector('#onlineBadge')
    && /在线|离线/.test(document.querySelector('#onlineBadge').textContent);
  results['离线状态函数可调用'] = typeof window.eval('typeof prepareOffline') === 'string'
    && window.eval('typeof prepareOffline') === 'function'
    && typeof window.eval('typeof registerSW') === 'string'
    && window.eval('typeof registerSW') === 'function';
  const sGoal = document.querySelector('#sentenceGoal'), wGoal = document.querySelector('#wordGoal');
  const passEl = document.querySelector('#passScore');
  results['达标分数输入框默认80且为数字'] = !!passEl && passEl.type === 'number' && passEl.min === '0'
    && passEl.max === '100' && Number(passEl.value) === 80;
  try {
    passEl.value = '90'; passEl.dispatchEvent(new window.Event('change'));
    results['达标分数可修改'] = Number(passEl.value) === 90;
    passEl.value = '80'; passEl.dispatchEvent(new window.Event('change'));
  } catch (e) { results['达标分数可修改'] = false; errors.push('passScore input: ' + e.message); }
  results['句子/单词目标为数字输入框'] = !!sGoal && !!wGoal && sGoal.type === 'number' && wGoal.type === 'number'
    && sGoal.min === '0' && sGoal.max === '100' && wGoal.min === '0' && wGoal.max === '100';
  try {
    sGoal.value = '33'; sGoal.dispatchEvent(new window.Event('change'));
    results['数字目标可修改'] = Number(sGoal.value) === 33;
    sGoal.value = '999'; sGoal.dispatchEvent(new window.Event('change'));
    results['数字目标上限校验'] = Number(sGoal.value) === 100;
    sGoal.value = '20'; sGoal.dispatchEvent(new window.Event('change'));
  } catch (e) { results['数字目标可修改'] = false; errors.push('goal input: ' + e.message); }
  try {
    const androidBtn = document.querySelector('#helpSeg button[data-p="android"]');
    androidBtn.click(); await sleep(30);
    results['说明 tab 可切换'] = document.querySelector('#helpSteps').textContent.indexOf('Chrome') > -1
      && document.querySelector('#helpSeg button[data-p="android"]').classList.contains('on');
  } catch (e) { results['说明 tab 可切换'] = false; errors.push('help tab: ' + e.message); }

  // 字幕解析（标准 SRT：条目间空行；验证 en/zh 分离与 source 透传）
  try {
    const srt = '1\n00:00:01,000 --> 00:00:03,000\nI really like this show a lot.\n我真的非常喜欢这个节目\n\n2\n00:00:03,500 --> 00:00:05,000\nThe acting was amazing.\n表演太精彩了';
    const parsed = window.parseSubtitles(srt, 'test.srt');
    const ok = parsed.length === 2 && parsed.every(p => p.en && p.zh && p.source === 'test.srt');
    results['字幕解析(SRT 双语 2 条)'] = ok;
  } catch (e) { results['字幕解析(SRT 双语 2 条)'] = false; errors.push('parseSubtitles: ' + e.message); }

  // 打开跟读弹层 → 模拟录音 → 音素反馈 → 关闭
  go('#/home'); await sleep(80);
  const firstCard = document.querySelector('#view [data-open]');
  results['打开跟读弹层'] = false;
  if (firstCard) {
    firstCard.click(); await sleep(60);
    results['打开跟读弹层'] = document.querySelector('#practiceRoot .en-line') !== null;
    results['弹层有开始跟读按钮'] = document.querySelector('#btnRec') !== null;
    results['弹层有学习进度条'] = document.querySelector('#practiceRoot .prac-prog .bar > i') !== null
      && /第\s*\d+\s*\/\s*\d+\s*句/.test((document.querySelector('.prac-prog .pp-head')||{textContent:''}).textContent);
    results['弹层有双模式切换'] = document.querySelectorAll('#modeSeg button').length === 2;
    results['练习句单词可点读'] = document.querySelectorAll('#pracEn .wtok-click').length > 0
      && /点句中任意单词/.test((document.querySelector('.word-tap-tip')||{textContent:''}).textContent);
    try {
      const listenBtn = document.querySelector('#modeSeg button[data-v="listen"]');
      listenBtn.click(); await sleep(30);
      results['模式可切到先听后读'] = document.querySelector('#modeSeg button[data-v="listen"]').classList.contains('on')
        && /听后跟读/.test(document.querySelector('#btnRec').textContent);
      document.querySelector('#modeSeg button[data-v="direct"]').click(); await sleep(30);
    } catch (e) { results['模式可切到先听后读'] = false; errors.push('mode switch: ' + e.message); }
    try {
      results['弹层有跳过按钮'] = document.querySelector('#btnSkip') !== null
        && /不计入今日学习/.test((document.querySelector('#btnSkip')||{textContent:''}).textContent);
      const beforeSkip = document.querySelector('#pracEn').textContent.trim();
      document.querySelector('#btnSkip').click(); await sleep(60);
      const afterSkip = document.querySelector('#pracEn').textContent.trim();
      results['跳过后推进到下一句'] = afterSkip !== beforeSkip;
      const prevBtn0 = document.querySelector('#ppPrev');
      if (prevBtn0 && !prevBtn0.disabled) { prevBtn0.click(); await sleep(40); }
    } catch (e) { results['弹层有跳过按钮'] = false; errors.push('skip flow: ' + e.message); }
    try {
      const before = document.querySelector('#pracEn').textContent.trim();
      const nextBtn = document.querySelector('#ppNext');
      results['有下一句按钮'] = !!nextBtn && !nextBtn.disabled;
      nextBtn.click(); await sleep(60);
      const after = document.querySelector('#pracEn').textContent.trim();
      results['下一句可切换句子'] = after !== before && document.querySelector('#practiceRoot .prac-prog') !== null;
      const prevBtn = document.querySelector('#ppPrev');
      if (prevBtn && !prevBtn.disabled) { prevBtn.click(); await sleep(40); }
      results['上一句可回退'] = document.querySelector('#pracEn').textContent.trim() === before;
    } catch (e) { errors.push('nav flow: ' + e.message); }
    try {
      const rec = document.querySelector('#btnRec');
      rec.click(); await sleep(120);
      const resEl = document.querySelector('#result');
      results['录音后结果渲染'] = resEl && resEl.classList.contains('show');
      results['结果显示分数环'] = !!document.querySelector('#result .score-ring');
      results['结果显示词高亮'] = document.querySelectorAll('#pracEn .wtok').length;
      results['结果页词高亮仍可点读'] = document.querySelectorAll('#pracEn .wtok.wtok-click').length
        === document.querySelectorAll('#pracEn .wtok').length;
      results['结果页有下一句按钮'] = document.querySelector('#btnNext') !== null;
      results['结果页有回放我的按钮'] = document.querySelector('#btnPlayMine') !== null
        && !!document.querySelector('.replay-tip');
    } catch (e) { errors.push('record flow: ' + e.message); }
    const closeBtn = document.querySelector('#pracClose');
    if (closeBtn) { closeBtn.click(); await sleep(60); }
    results['关闭弹层'] = document.querySelector('#practiceRoot .en-line') === null;
    const homeWord = document.querySelector('#view .sentence-en .wtok-click');
    if (homeWord) {
      homeWord.click(); await sleep(50);
      results['点单词不误开练习弹层'] = document.querySelector('#practiceRoot .en-line') === null;
      const pop = document.querySelector('#wordPop');
      results['点词弹出释义气泡'] = !!pop && pop.classList.contains('show') && /wp-word/.test(pop.innerHTML);
    }
  }

  // 情景理解卡：入口、画面插画、中文讲解、使用场景、关键词、翻句、关闭
  go('#/home'); await sleep(80);
  try {
    results['句子卡片有情景理解入口'] = document.querySelectorAll('#view .scene-btn').length > 0
      && !!document.querySelector('#view [data-scene]');
    const sb = document.querySelector('#view .scene-btn');
    if (sb) {
      sb.click(); await sleep(70);
      results['情景卡可打开'] = document.querySelector('#sceneRoot').classList.contains('show')
        && !!document.querySelector('#sceneRoot .scene-hero')
        && !!document.querySelector('#sceneRoot .scene-illu');
      results['情景卡含画面插画与分类'] = /[\u{1F300}-\u{1FAFF}]/u.test(document.querySelector('#sceneRoot .scene-illu').textContent)
        && !!document.querySelector('#sceneRoot .scene-scenetag');
      results['情景卡含讲解与使用场景'] = /这句话在说什么/.test(document.querySelector('#sceneRoot').textContent)
        && /什么时候用/.test(document.querySelector('#sceneRoot').textContent)
        && document.querySelectorAll('#sceneRoot .scene-step').length >= 1;
      results['情景卡有听整句与去跟读'] = !!document.querySelector('#scListen') && !!document.querySelector('#scPrac');
      const kwCount = document.querySelectorAll('#sceneRoot .sc-word').length;
      results['情景卡关键词数合理'] = kwCount <= 5; // 0~5 均可（部分句子词库无匹配）
      if (document.querySelector('#scNext')) {
        const before = document.querySelector('#sceneRoot .scene-en').textContent;
        document.querySelector('#scNext').click(); await sleep(50);
        results['情景卡可翻到下一句'] = document.querySelector('#sceneRoot .scene-en').textContent !== before;
      }
      if (document.querySelector('#scClose')) {
        document.querySelector('#scClose').click(); await sleep(40);
      }
      results['情景卡可关闭'] = !document.querySelector('#sceneRoot').classList.contains('show');
    }
    // 关键词生成函数：给出有释义的实词
    const kwFn = window.eval(`(function(){var r=sceneKeywords({en:'Could you say that again more slowly, please?',cat:'daily'});return r.map(function(k){return k.en;});})()`);
    results['关键词提取跳过虚词'] = Array.isArray(kwFn) && kwFn.indexOf('you') < 0 && kwFn.indexOf('that') < 0 && kwFn.length > 0;
  } catch (e) { results['情景卡可打开'] = false; errors.push('scene card: ' + e.message); }

  // 已学内容弹层（录音后已有 progress 记录）
  go('#/home'); await sleep(80);
  const learnedBtn = document.querySelector('#btnLearned');
  if (learnedBtn) {
    learnedBtn.click(); await sleep(60);
    results['已学内容弹层可打开'] = document.querySelector('#learnedRoot').classList.contains('show')
      && document.querySelectorAll('#learnedRoot .lr-item').length > 0;
    const lc = document.querySelector('#learnedClose');
    if (lc) { lc.click(); await sleep(40); }
    results['已学内容弹层可关闭'] = !document.querySelector('#learnedRoot').classList.contains('show');
  }

  // 单词速配：入口、词池、配对流程、计时结束
  go('#/home'); await sleep(80);
  try {
    results['主页有单词速配入口'] = !!document.querySelector('#matchEntry')
      && !!document.querySelector('#btnMatch')
      && /限时挑战/.test(document.querySelector('#matchEntry').textContent);
    document.querySelector('#btnMatch').click(); await sleep(60);
    results['速配打开显示时长选择'] = document.querySelector('#matchRoot').classList.contains('show')
      && !!document.querySelector('#mDur')
      && document.querySelectorAll('#mDur button').length === 3;
    const pool = window.eval('buildMatchPool()');
    results['速配词池释义唯一且量足'] = Array.isArray(pool) && pool.length >= 20
      && new Set(pool.map(p => p.zh)).size === pool.length
      && pool.every(p => p.en && p.zh && p.zh.length <= 14);
    window.eval('matchPool=buildMatchPool()');
    document.querySelector('#mDur button[data-v="30"]').click();
    document.querySelector('#mStart').click(); await sleep(60);
    const lefts = [...document.querySelectorAll('#matchLeft [data-k]')];
    const rights = [...document.querySelectorAll('#matchRight [data-k]')];
    results['速配开局左右各5个且 key 对应'] = lefts.length === 5 && rights.length === 5
      && lefts.map(b => b.dataset.k).sort().join() === rights.map(b => b.dataset.k).sort().join();
    results['速配卡片带图标和音效开关'] = !!document.querySelector('#mSfx')
      && document.querySelectorAll('#matchLeft .mt-ico').length === 5
      && document.querySelectorAll('#matchRight .mt-ico').length === 5;
    // 取第一个 key，左右各点它 → 正确配对
    const k0 = lefts[0].dataset.k;
    window.eval(`matchPick('l',${k0},document.querySelector('#matchLeft [data-k="${k0}"]'))`);
    window.eval(`matchPick('r',${k0},document.querySelector('#matchRight [data-k="${k0}"]'))`);
    await sleep(30);
    results['速配配对正确加分并消除'] = window.eval('MATCH.score') > 0
      && window.eval('MATCH.matched') === 1
      && window.eval('MATCH.combo') === 1;
    await sleep(420); // 等自动补新词
    results['速配配对后自动补新词'] = window.eval('MATCH.lock') === false
      && document.querySelectorAll('#matchLeft [data-k]').length === 5;
    // 错误配对：连击归零
    const lk = document.querySelector('#matchLeft [data-k]').dataset.k;
    const rks = [...document.querySelectorAll('#matchRight [data-k]')].map(b => b.dataset.k);
    const wrongK = rks.find(x => x !== lk);
    if (wrongK != null) {
      window.eval(`matchPick('l',${lk},document.querySelector('#matchLeft [data-k="${lk}"]'))`);
      window.eval(`matchPick('r',${wrongK},document.querySelector('#matchRight [data-k="${wrongK}"]'))`);
      await sleep(30);
      results['速配错误配对连击归零'] = window.eval('MATCH.combo') === 0;
      await sleep(480);
    }
    // 时长结束显示成绩
    window.eval('MATCH.left=1'); await sleep(1200);
    results['速配倒计时结束显示成绩'] = !!document.querySelector('.match-over') && !!document.querySelector('#mAgain');
    const sc = window.eval('MATCH.score');
    results['速配最高分写入存档'] = window.eval('Number(store.matchBest||0)') >= sc;
    const mc = document.querySelector('#mClose2'); if (mc) { mc.click(); await sleep(40); }
    results['速配可关闭'] = !document.querySelector('#matchRoot').classList.contains('show');
  } catch (e) { results['主页有单词速配入口'] = false; errors.push('match game: ' + e.message); }

  // 单词消消乐（30 关闯关 · 抓大鹅式层叠三消）
  go('#/home'); await sleep(60);
  try {
    results['主页有单词消消乐入口'] = !!document.querySelector('#stackEntry')
      && !!document.querySelector('#btnStack')
      && /30 关闯关/.test(document.querySelector('#stackEntry').textContent)
      && /层叠三消/.test(document.querySelector('#stackEntry').textContent);
    document.querySelector('#btnStack').click(); await sleep(60);
    const map = window.eval(`(function(){
      return {show:document.querySelector('#stackRoot').classList.contains('show'),
        chapters:document.querySelectorAll('#stChapters button').length,
        levels:document.querySelectorAll('#stGrid .sl-lv').length,
        unlocked:document.querySelectorAll('#stGrid .sl-lv:not(.locked)').length,
        locked:document.querySelectorAll('#stGrid .sl-lv.locked').length,
        hasNext:!!document.querySelector('#stGrid .sl-lv.next')};
    })()`);
    results['消消乐30关地图仅首关解锁'] = map.show && map.chapters===3 && map.levels===10
      && map.unlocked===1 && map.locked===9 && map.hasNext && !!document.querySelector('#stSfx');
    // 锁定关卡点了也不进入
    window.eval(`(function(){var b=document.querySelector('#stGrid .sl-lv.locked'); if(b) b.click();})()`);
    await sleep(30);
    results['消消乐未解锁关卡不可进入'] = window.eval('STACK.running')===false;
    const deck = window.eval(`(function(){
      if(!matchPool) matchPool=buildMatchPool();
      function stat(n){
        var d=buildStackDeck(n), cnt={}; d.forEach(function(c){cnt[c.key]=(cnt[c.key]||0)+1;});
        var keys=Object.keys(cnt), g={};
        d.forEach(function(c){(g[c.key]=g[c.key]||[]).push(c);});
        // 同词三张的平均散落距离 + 平均跨层数（抓大鹅乱序：同类应分散而非垂直对齐）
        var sumSpread=0, sumLayers=0;
        keys.forEach(function(k){
          var a=g[k], ly={}; a.forEach(function(c){ly[c.layer]=1;});
          sumLayers+=Object.keys(ly).length;
          for(var i=0;i<a.length;i++)for(var j=i+1;j<a.length;j++)
            sumSpread+=Math.hypot(a[i].x-a[j].x,a[i].y-a[j].y);
        });
        return {len:d.length, keys:keys.length, each3:keys.every(function(k){return cnt[k]===3;}),
          faces:d.every(function(c){return c.face==='en'||c.face==='zh';}),
          layered:d.some(function(c){return c.layer>0;}),
          avgSpread:keys.length?Math.round(sumSpread/keys.length):0,
          avgLayers:keys.length?sumLayers/keys.length:0};
      }
      // 洗牌道具：卡位整体重排后坐标仍合法、每词仍恰好 3 张
      var sd=buildStackDeck(21);
      STACK.cards=sd; STACK.running=true; STACK.lock=false; STACK.shuffleLeft=2; STACK.slot=[]; STACK.slot.length=0;
      var before=sd.map(function(c){return c.key+':'+c.x.toFixed(1)+','+c.y.toFixed(1)+','+c.layer;}).sort().join('|');
      stackReshuffle();
      var after=STACK.cards.map(function(c){return c.key+':'+c.x.toFixed(1)+','+c.y.toFixed(1)+','+c.layer;}).sort().join('|');
      var inBounds=STACK.cards.every(function(c){return c.x>=2&&c.x<=240&&c.y>=2&&c.y<=226&&c.layer>=0&&c.layer<6;});
      var cnt2={}; STACK.cards.forEach(function(c){cnt2[c.key]=(cnt2[c.key]||0)+1;});
      // 金字塔分层：底层多、顶层少；同关两次布局应不同（每局位置全变）
      var d21=buildStackDeck(21);
      var lay={}; d21.forEach(function(c){lay[c.layer]=(lay[c.layer]||0)+1;});
      var layKeys=Object.keys(lay).sort(function(a,b){return a-b;});
      var pyramid=lay[layKeys[0]]>lay[layKeys[layKeys.length-1]];
      function sig(){return buildStackDeck(21).map(function(c){return c.x.toFixed(1)+','+c.y.toFixed(1)+','+c.layer;}).sort().join('|');}
      var layoutA=sig(), layoutB=sig();
      // 每次进入换词：连续两次抽词的词集合应不同
      function keySig(){var d=buildStackDeck(1), s={}; d.forEach(function(c){s[c.key]=1;}); return Object.keys(s).sort().join('|');}
      var wordsA=keySig(), wordsB=keySig();
      return {first:stat(1), hard:stat(21), cfg1:stackLevelCfg(1), cfg30:stackLevelCfg(30),
        shuffle:{changed:before!==after, inBounds:inBounds, each3:Object.keys(cnt2).every(function(k){return cnt2[k]===3;})},
        pyramid:pyramid, perLayer:layKeys.map(function(k){return lay[k];}), layoutsDiffer:layoutA!==layoutB,
        wordsDiffer:wordsA!==wordsB};
    })()`);
    results['消消乐牌堆每词三张且分层'] = deck.first.len===24 && deck.first.keys===8 && deck.first.each3 && deck.first.faces && deck.first.layered
      && deck.hard.len===42 && deck.hard.keys===14 && deck.hard.each3
      && deck.cfg1.n===8 && deck.cfg30.n===17 && deck.cfg30.par>deck.cfg1.par;
    results['消消乐每局随机换词'] = deck.wordsDiffer===true;
    results['消消乐时长随关卡增大'] = deck.cfg1.limit>=300 && deck.cfg30.limit>deck.cfg1.limit && deck.cfg30.n>deck.cfg1.n;
    // 抓大鹅式乱序：同词三张分散（平均散落>120、平均跨>1层），洗牌道具坐标合法且保持每词三张
    // 可玩性版：同词三张落在相近层（平均跨层≤2，不再隔好几层），但仍横向散开、每局位置全变
    results['消消乐同词三张落在相近层可凑齐'] = deck.hard.avgLayers<=2 && deck.hard.avgLayers>=1
      && deck.hard.avgSpread>40 && deck.first.avgSpread>25;
    results['消消乐洗牌道具整体重排坐标且守恒'] = deck.shuffle.changed===true && deck.shuffle.inBounds===true && deck.shuffle.each3===true;
    results['消消乐金字塔分层且每局位置全变'] = deck.pyramid===true && deck.layoutsDiffer===true;
    // 点第 1 关开局
    window.eval(`document.querySelector('#stGrid .sl-lv[data-i="1"]').click()`); await sleep(60);
    results['消消乐开局渲染18张且有可点卡'] = document.querySelectorAll('#stackBoard .sk-card').length===24
      && document.querySelectorAll('#stackBoard .sk-card.clickable').length>0
      && window.eval('STACK.running')===true && window.eval('STACK.total')===8 && window.eval('STACK.levelIdx')===1;
    results['消消乐卡片带词义图标'] = document.querySelectorAll('#stackBoard .sk-card .sk-ico').length===24
      && window.eval('STACK.cards.every(function(c){return !!c.icon;})')===true;
    // 💡 提示：点一次高亮若干可点卡，次数减 1
    results['消消乐提示高亮可消组'] = window.eval(`(function(){
      var before=Number(STACK.hintLeft)||0;
      var btn=document.querySelector('#skHint'); if(!btn) return false;
      btn.click();
      var lit=document.querySelectorAll('#stackBoard .sk-card.hint').length;
      return lit>0 && (Number(STACK.hintLeft)||0)===before-1;
    })()`)===true;
    results['消消乐海滩战场与四道具'] = !!document.querySelector('.stack-play-sheet .beach-art')
      && document.querySelectorAll('#stackRoot .stack-tools button').length===4
      && !!document.querySelector('#skProgress') && /^\d+%$/.test(document.querySelector('#skProgress').textContent);
    const tick = window.eval(`(function(){
      var before=STACK.deadline, n=STACK.addLeft;
      document.querySelector('#skTimeBoost').click();
      return {ok:STACK.deadline>=before+29000 && STACK.addLeft===n-1, text:document.querySelector('#skTime').textContent};
    })()`);
    results['消消乐倒计时与加时道具'] = tick.ok && /^\d+:\d{2}$/.test(tick.text);
    const shop = window.eval(`(function(){
      var coins=Number(store.stackCoins)||0, sh=STACK.shuffleLeft;
      document.querySelector('#skShop').click();
      var opened=!!document.querySelector('#stackShopLayer');
      var buy=document.querySelector('#stackShopLayer [data-buy="shuffle"]'); if(buy) buy.click();
      return {opened:opened, closed:!document.querySelector('#stackShopLayer'),
        bought:STACK.shuffleLeft===sh+1, spent:(Number(store.stackCoins)||0)===coins-60};
    })()`);
    results['消消乐海边小铺可购买道具'] = shop.opened && shop.closed && shop.bought && shop.spent;
    // 朗读规则：点中文卡不念（避免英文音源念中文），点英文卡才念
    results['消消乐中文卡不朗读英文卡朗读'] = window.eval(`(function(){
      var realSpeak=window.speak, calls=[]; window.speak=function(t){calls.push(t);};
      try{
        var zh=STACK.cards.find(function(c){return c.face==='zh'&&!c.taken&&!stackBlocked(c);});
        var en=STACK.cards.find(function(c){return c.face==='en'&&!c.taken&&!stackBlocked(c);});
        if(!zh||!en) return false;
        stackTake(zh.id); var afterZh=calls.length;
        stackTake(en.id); var afterEn=calls.length;
        return afterZh===0 && afterEn===1;
      }finally{ window.speak=realSpeak; STACK.slot=[]; STACK.cards.forEach(function(c){c.taken=false;}); stackDrawSlot(); }
    })()`)===true;
    // 语音看门狗：点卡 quick 朗读若 2s 内未出声会被放弃；游戏结束强制停音且二次 cancel
    const wdSetup = window.eval(`(function(){
      window.__wdHas = typeof clearSpeakWatchdog==='function' && typeof stopGameSpeech==='function'
        && typeof armSpeakWatchdog==='function';
      window.__wdCancel=0;
      window.__wdRealCancel=window.speechSynthesis.cancel;
      window.speechSynthesis.cancel=function(){ window.__wdCancel++; };
      stopGameSpeech();
      return window.__wdCancel>=1; // 立即 cancel 一次
    })()`);
    await sleep(90);
    const wdFinal = window.eval(`(function(){
      var ok=window.speechSynthesis.cancel;
      window.speechSynthesis.cancel=window.__wdRealCancel;
      return {has:window.__wdHas, count:window.__wdCancel};
    })()`);
    results['消消乐语音看门狗与结束强停'] = wdSetup===true && wdFinal.has===true && wdFinal.count>=2;
    // 点英文卡走 quick 低延迟通道（speak 第二参数带 quick:true）
    results['消消乐点卡用低延迟朗读通道'] = window.eval(`(function(){
      var realSpeak=window.speak, opts=[]; window.speak=function(t,o){opts.push(o);};
      try{
        var en=STACK.cards.find(function(c){return c.face==='en'&&!c.taken&&!stackBlocked(c);});
        if(!en) return false; stackTake(en.id);
        return opts.length===1 && !!(opts[0]&&opts[0].quick===true);
      }finally{ window.speak=realSpeak; STACK.slot=[]; STACK.cards.forEach(function(c){c.taken=false;}); stackDrawSlot(); }
    })()`)===true;
    // 点一张可点卡进暂存栏
    window.eval(`(function(){var c=STACK.cards.find(function(x){return !x.taken&&!stackBlocked(x);});stackTake(c.id);})()`);
    await sleep(30);
    results['消消乐点卡进暂存栏'] = window.eval('STACK.slot.length')===1
      && document.querySelectorAll('#ssCells .ss-cell.filled').length===1
      && document.querySelectorAll('#ssCells .ss-ico').length===1;
    // 凑齐同一词三张 → 消除计分（把同词三张移到顶层避免遮挡后依次点）
    window.eval(`(function(){
      STACK.slot=[];
      var key=STACK.cards[0].key;
      var group=STACK.cards.filter(function(c){return c.key===key;});
      group.forEach(function(c,i){c.taken=false;c.layer=999;c.x=10+i*70;c.y=10;});
      group.forEach(function(c){stackTake(c.id);});
    })()`);
    await sleep(430);
    results['消消乐凑三张消除并计分'] = window.eval('STACK.cleared')===1
      && window.eval('STACK.score')>0 && window.eval('STACK.slot.length')===0;
    // 消除后在下方小窗口显示刚消掉的单词（英文可点 + 中文释义），且英文与消除词组一致
    results['消消乐消除后显示词义小窗口'] = window.eval(`(function(){
      var el=document.querySelector('#stackLastWord'); if(!el) return false;
      var en=el.querySelector('.lw-en'), zh=el.querySelector('.lw-zh');
      if(!en||!zh||!en.textContent.trim()) return false;
      // 显示的英文能在本关词池查到，且中文释义与词池一致
      var hit=STACK.pool.find(function(p){return p.en===en.textContent;});
      return !!hit && zh.textContent===hit.zh;
    })()`)===true;
    // 点小窗口英文可重新朗读（消除本身不再自动补念）
    results['消消乐小窗口英文可点朗读'] = window.eval(`(function(){
      var realSpeak=window.speak, calls=[]; window.speak=function(t){calls.push(t);};
      try{ var btn=document.querySelector('#stackLastWord .lw-en'); if(!btn) return false; btn.click(); return calls.length===1; }
      finally{ window.speak=realSpeak; }
    })()`)===true;
    // 打乱道具
    const bs=window.eval('STACK.shuffleLeft');
    window.eval('stackReshuffle()'); await sleep(20);
    results['消消乐打乱道具可用'] = window.eval('STACK.shuffleLeft')===bs-1;
    // 撤回道具
    window.eval(`(function(){var c=STACK.cards.find(function(x){return !x.taken&&!stackBlocked(x);});stackTake(c.id);})()`);
    await sleep(30);
    const bu=window.eval('STACK.undoLeft');
    window.eval('stackUndo()'); await sleep(20);
    results['消消乐撤回道具可用'] = window.eval('STACK.undoLeft')===bu-1 && window.eval('STACK.slot.length')===0;
    // 失败结算
    window.eval('stackEnd(false)'); await sleep(40);
    results['消消乐失败结算显示'] = window.eval('STACK.running')===false
      && /暂存栏满了/.test(document.querySelector('#stackRoot').textContent);
    // 再来一局 → 通关结算 + 星级/解锁/最高分
    const ag=document.querySelector('#stAgain'); if(ag){ ag.click(); await sleep(40); }
    window.eval('stackBegin(1)'); await sleep(30);
    window.eval('stackEnd(true)'); await sleep(40);
    results['消消乐通关写入星级并解锁下一关'] = window.eval('Number(store.stackLevels[1]&&store.stackLevels[1].stars||0)')>=1
      && window.eval('Number(store.stackUnlocked||1)')>=2
      && !!document.querySelector('.so-stars') && !!document.querySelector('#stNext');
    results['消消乐通关写入最高分'] = window.eval('Number(store.stackBest||0)')>0
      && !!document.querySelector('#stackRoot .stack-setup');
    const nx=document.querySelector('#stNext'); if(nx){ nx.click(); await sleep(40); }
    results['消消乐下一关按钮可进入第2关'] = window.eval('STACK.levelIdx')===2 && window.eval('STACK.running')===true;
    const cl=document.querySelector('#stClose'); if(cl){ cl.click(); await sleep(30); }
    results['消消乐可关闭'] = !document.querySelector('#stackRoot').classList.contains('show');
  } catch (e) { results['主页有单词消消乐入口'] = false; errors.push('stack game: ' + e.message); }
  // 复习页不再有速配入口
  go('#/review'); await sleep(60);
  results['复习页已无速配入口'] = !document.querySelector('#matchEntry') && !document.querySelector('#btnMatch');
  go('#/home'); await sleep(50);

  console.log('================ 冒烟测试结果 ================');
  for (const [k, v] of Object.entries(results)) console.log('  ' + k + ':', JSON.stringify(v));
  if (scriptErrors.length) console.log('\n❌ 脚本运行时错误:', scriptErrors);
  if (consoleErrors.length) console.log('\n⚠️ console.error 记录:', consoleErrors);
  if (errors.length) console.log('\n❌ 测试流程错误:', errors);

  const pass = scriptErrors.length === 0 && errors.length === 0 &&
    results['tabbar 按钮数'] === 4 &&
    results['英文日期时间'] === true &&
    results['开始学习卡片'] === true &&
    results['home 有「练习天数」'] === true &&
    results['home 有「已学内容」'] === true &&
    results['数字目标可修改'] === true &&
    results['统计 tab 已移除'] === true &&
    results['字幕解析(SRT 双语 2 条)'] === true &&
    results['打开跟读弹层'] === true &&
    results['录音后结果渲染'] === true &&
    results['已学内容弹层可打开'] === true &&
    results['句子卡片有情景理解入口'] === true &&
    results['情景卡可打开'] === true &&
    results['情景卡含画面插画与分类'] === true &&
    results['情景卡含讲解与使用场景'] === true &&
    results['情景卡有听整句与去跟读'] === true &&
    results['情景卡可关闭'] === true &&
    results['关键词提取跳过虚词'] === true &&
    results['今日新词卡带可爱图标'] === true &&
    results['首页有显眼的单词学习中心'] === true &&
    results['游戏音效开关存在且默认开启'] === true &&
    results['游戏音效可关闭'] === true &&
    results['离线准备面板存在'] === true &&
    results['顶栏在线状态徽章存在'] === true &&
    results['离线状态函数可调用'] === true &&
    results['主页有单词速配入口'] === true &&
    results['速配卡片带图标和音效开关'] === true &&
    results['复习页已无速配入口'] === true &&
    results['速配开局左右各5个且 key 对应'] === true &&
    results['速配配对正确加分并消除'] === true &&
    results['速配倒计时结束显示成绩'] === true &&
    results['主页有单词消消乐入口'] === true &&
    results['消消乐30关地图仅首关解锁'] === true &&
    results['消消乐未解锁关卡不可进入'] === true &&
    results['消消乐牌堆每词三张且分层'] === true &&
    results['消消乐每局随机换词'] === true &&
    results['消消乐时长随关卡增大'] === true &&
    results['消消乐同词三张落在相近层可凑齐'] === true &&
    results['消消乐提示高亮可消组'] === true &&
    results['消消乐洗牌道具整体重排坐标且守恒'] === true &&
    results['消消乐金字塔分层且每局位置全变'] === true &&
    results['消消乐卡片带词义图标'] === true &&
    results['消消乐海滩战场与四道具'] === true &&
    results['消消乐倒计时与加时道具'] === true &&
    results['消消乐海边小铺可购买道具'] === true &&
    results['消消乐中文卡不朗读英文卡朗读'] === true &&
    results['消消乐语音看门狗与结束强停'] === true &&
    results['消消乐点卡用低延迟朗读通道'] === true &&
    results['消消乐点卡进暂存栏'] === true &&
    results['消消乐凑三张消除并计分'] === true &&
    results['消消乐消除后显示词义小窗口'] === true &&
    results['消消乐小窗口英文可点朗读'] === true &&
    results['消消乐通关写入星级并解锁下一关'] === true &&
    results['消消乐下一关按钮可进入第2关'] === true &&
    results['消消乐通关写入最高分'] === true &&
    results['消消乐可关闭'] === true;
  console.log('\n总体: ' + (pass ? '✅ PASS' : '❌ FAIL'));
  window.close();
  process.exit(pass ? 0 : 1);
})().catch(e => { console.error('FATAL', e); process.exit(2); });
