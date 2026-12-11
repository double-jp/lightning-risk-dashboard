// Claude 대시보드 실행 환경(dash.calc / dash.draw / dash.data / dash.params)을 브라우저만으로 흉내 내는 작은 런타임.
// 대시보드 본문 스크립트는 그대로 두고 이 파일만 앞에 불러 GitHub Pages에서 돌림.
(() => {
  const DATA = {
    monthly: 'data/kr_lightning_monthly.csv', areas: 'data/kr_district_area.csv',
    gn_boundary: 'data/kr_boundary.json', emd_boundary: 'data/kr_emd_boundary.json',
    pt_grid: 'data/grid_5km.csv', pt_gridm: 'data/grid_5km_monthly.csv', pt_hourm: 'data/hourly_monthly.csv',
    pt_distm: 'data/district_monthly.csv', pt_emdm: 'data/emd_monthly.csv', emd: 'data/emd_summary.csv',
    outage: 'data/outage_lightning.csv', outage_ioep: 'data/power_outages.csv',
    now: 'https://raw.githubusercontent.com/double-jp/lightning-risk-dashboard/live/now.json' // 매시간 Actions가 바꿈
  };
  const raw = {}, calcs = {}, draws = {};
  let cache = {}, pending = false;
  let params = Object.fromEntries(new URLSearchParams(location.hash.slice(1)));

  const data = (name) => {
    if (name in cache) return cache[name];
    if (name in raw) return (cache[name] = raw[name]);
    const c = calcs[name];
    if (!c) return (cache[name] = { status: 'error', data: null });
    cache[name] = { status: 'loading', data: null }; // 순환 참조 방지
    const ins = c.inputs.map(data);
    if (ins.some((s) => s.status === 'error')) return (cache[name] = { status: 'error', data: null });
    if (ins.some((s) => s.status !== 'ok')) return (cache[name] = { status: 'loading', data: null });
    try { return (cache[name] = { status: 'ok', data: c.fn(...ins.map((s) => s.data)) }); }
    catch (e) { console.error('calc', name, e); return (cache[name] = { status: 'error', data: null }); }
  };
  const render = () => {
    pending = false; cache = {};
    for (const el of document.querySelectorAll('[data-draw]')) {
      const f = draws[el.dataset.draw], v = el.closest('[data-view]');
      if (v && v.hidden) continue; // 보이지 않는 메뉴 화면은 그리지 않음(폭 0이고 계산만 늘어남)
      if (f) try { f(el); } catch (e) { console.error('draw', el.dataset.draw, e); }
    }
  };
  const schedule = () => { if (!pending) { pending = true; requestAnimationFrame(render); } };

  window.dash = {
    calc: (name, o) => { calcs[name] = o; },
    draw: (name, f) => { draws[name] = f; },
    data,
    params: () => ({ ...params }),
    setParams: (o) => {
      for (const [k, v] of Object.entries(o)) { if (v == null || v === '') delete params[k]; else params[k] = String(v); }
      history.replaceState(null, '', '#' + new URLSearchParams(params)); // 지금 보는 화면을 주소로 공유할 수 있게
      schedule();
    },
    resetParams: () => { params = {}; history.replaceState(null, '', location.pathname + location.search); schedule(); },
    colors: ['#2f6fdb', '#4e79a7', '#59a14f', '#e15759', '#b07aa1', '#76b7b2']
  };

  for (const [name, url] of Object.entries(DATA)) {
    raw[name] = { status: 'loading', data: null };
    (url.endsWith('.json') ? d3.json(url) : d3.csv(url)).then(
      (d) => { raw[name] = { status: 'ok', data: d }; schedule(); },
      (e) => { console.error('load', url, e); raw[name] = { status: 'error', data: null }; schedule(); });
  }
  addEventListener('DOMContentLoaded', schedule);
  addEventListener('hashchange', () => { params = Object.fromEntries(new URLSearchParams(location.hash.slice(1))); schedule(); });
  let rt; addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(schedule, 200); });
  if ('serviceWorker' in navigator) addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
})();
