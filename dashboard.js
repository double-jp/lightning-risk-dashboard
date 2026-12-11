// 대시보드 본문 스크립트(Claude 대시보드 files/index.html의 <script> 부분과 같음). dash-shim.js가 dash.* 를 제공
// 지역 선택(sido: '경남' 같은 시도 약칭, 비면 전국)은 화면 필터. 아래 *_sel·*_bnd 계산이 거른 행을 나머지 계산에 넘김
// 권역(region)은 시도 묶음. 시도를 고르면 그 시도, 아니면 고른 권역의 시도들, 둘 다 없으면 전국
window.REGIONS = { '수도권': ['서울', '인천', '경기'], '동부': ['부산', '대구', '울산', '경남', '경북'], '서부': ['광주', '전남', '전북', '제주'], '중부': ['대전', '세종', '충남', '충북', '강원'] };
window.REGION_OF = Object.fromEntries(Object.entries(REGIONS).flatMap(([g, ss]) => ss.map((s) => [s, g])));
window.sidoOf = (p) => p.sido || '';
// sido는 '경남,경북'처럼 쉼표로 고른 권역 안의 시도 여러 개를 담음
window.lgSidos = () => String(dash.params().sido || '').split(',').filter(Boolean);
window.lgWhere = () => lgSidos().join('·') || dash.params().region || '전국';
window.sidoOk = (sido) => { const p = dash.params(), ss = lgSidos(); return ss.length ? ss.includes(sido) : p.region ? REGION_OF[sido] === p.region : true; };
window.bySido = (rows) => { const p = dash.params(); return p.sido || p.region ? rows.filter((r) => sidoOk(r.sido)) : rows; };
window.asFc = (raw) => Array.isArray(raw) ? (raw[0] && raw[0].type === 'FeatureCollection' ? raw[0] : { type: 'FeatureCollection', features: raw }) : raw;
const fcBySido = (raw) => { const fc = asFc(raw), p = dash.params(); return fc && (p.sido || p.region) ? { type: 'FeatureCollection', features: fc.features.filter((f) => sidoOk(f.properties.sido)) } : fc; };
// 전국 지도에서만: 권역별로 옅게 칠하고, 누른 곳의 권역으로 전환
window.lgNational = () => { const p = dash.params(); return !p.region && !p.sido; };
window.lgRegionFill = (f) => lgNational() ? dash.colors[Object.keys(REGIONS).indexOf(REGION_OF[f.properties.sido]) + 1] || 'var(--color-panel)' : 'var(--color-panel)';
window.lgRegionPick = (svg, proj, fc) => {
  if (!lgNational()) return;
  svg.style('cursor', 'pointer').on('click', (ev) => {
    const ll = proj.invert(d3.pointer(ev, svg.select('g.lg-zoom').node() || svg.node())), f = fc.features.find((x) => d3.geoContains(x, ll)), g = f && REGION_OF[f.properties.sido];
    if (g) dash.setParams({ region: g, sido: null, sgg: null });
  });
};
// 지도 확대·축소: 드래그로 이동, 휠 또는 버튼으로 확대(지도 위 휠은 페이지 스크롤 대신 확대). draw가 끝난 뒤 내용을 한 그룹으로 묶음
// focus([[x0,y0],[x1,y1]], 화면 좌표)를 주면 전국 지도에서 그 영역으로 확대해 들어감. '전국' 버튼은 전체로, '원래대로'는 그 영역으로
window.lgZoom = (el, svg, W, H, focus) => queueMicrotask(() => {
  const g = svg.append('g').attr('class', 'lg-zoom');
  svg.selectChildren().filter(function () { return this !== g.node() && this.tagName === 'g' || this.tagName === 'text'; }).each(function () { g.node().appendChild(this); });
  const z = d3.zoom().scaleExtent([1, 16]).translateExtent([[0, 0], [W, H]])
    .filter((ev) => !ev.button)
    .on('zoom', (ev) => {
      g.attr('transform', ev.transform);
      g.selectAll('.lg-pt').attr('transform', (d) => `translate(${d.x},${d.y}) scale(${1 / ev.transform.k})`); // 표시 크기는 그대로
    });
  svg.call(z).on('dblclick.zoom', null);
  const bar = document.createElement('div');
  bar.style.cssText = 'position:absolute;top:4px;right:4px;display:flex;gap:4px;z-index:4';
  let home = d3.zoomIdentity;
  if (focus) {
    const [[x0, y0], [x1, y1]] = focus, k = Math.max(1, Math.min(16, 0.9 / Math.max((x1 - x0) / W, (y1 - y0) / H)));
    home = d3.zoomIdentity.translate(W / 2, H / 2).scale(k).translate(-(x0 + x1) / 2, -(y0 + y1) / 2);
    svg.transition().duration(700).call(z.transform, home);
  }
  const btns = [['+', '확대', () => svg.transition().duration(250).call(z.scaleBy, 2)], ['−', '축소', () => svg.transition().duration(250).call(z.scaleBy, 0.5)],
    ['원래대로', '확대 원래대로', () => svg.transition().duration(250).call(z.transform, home)]];
  if (focus) btns.push(['전국', '전국 보기', () => svg.transition().duration(400).call(z.transform, d3.zoomIdentity)]);
  for (const [t, label, fn] of btns) {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'lg-pill g3'; b.textContent = t; b.setAttribute('aria-label', label);
    b.style.cssText = 'background:var(--color-panel);cursor:pointer;min-width:28px'; b.onclick = fn; bar.appendChild(b);
  }
  el.appendChild(bar);
});
// 메뉴: view 파라미터로 화면 하나만 보임. nav가 문서 앞쪽이라 다른 그림보다 먼저 돌아 숨길 화면을 정함
const VIEWS = { overview: '종합 상황', grade: '위험 등급', map: '낙뢰 지도', detail: '시간·강도 분석', emd: '읍면동 위험', outage: '낙뢰·정전', method: '설비 관리 기준' };
const PERIOD_VIEWS = new Set(['map', 'detail', 'emd']);
const curView = () => VIEWS[dash.params().view] ? dash.params().view : 'overview';
document.addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-go]');
  if (b) { dash.setParams({ view: b.dataset.go === 'overview' ? null : b.dataset.go }); scrollTo(0, 0); }
});
dash.draw('nav', (el) => {
  const v = curView();
  for (const b of el.querySelectorAll('[data-go]')) { if (b.dataset.go === v) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); }
  for (const s of document.querySelectorAll('[data-view]')) s.hidden = s.dataset.view !== v;
  document.querySelector('.tb-period').hidden = !(PERIOD_VIEWS.has(v) || (v === 'grade' && gradeEmd()));
  document.title = VIEWS[v] + ' · StrikeGrid';
});
dash.draw('view-title', (el) => { el.textContent = VIEWS[curView()]; });
// 작은 추세선: 값 배열을 선으로, 마지막 점 강조
window.lgSpark = (vals, w, h, color) => {
  const x = d3.scaleLinear().domain([0, vals.length - 1]).range([2, w - 3]);
  const y = d3.scaleLinear().domain([0, d3.max(vals) || 1]).range([h - 2, 2]);
  const svg = d3.create('svg').attr('class', 'spark').attr('width', w).attr('height', h).attr('aria-hidden', 'true');
  svg.append('path').attr('d', d3.area().x((d, i) => x(i)).y0(h - 2).y1(y)(vals)).style('fill', color).style('fill-opacity', 0.12);
  svg.append('path').attr('d', d3.line().x((d, i) => x(i)).y(y)(vals)).style('fill', 'none').style('stroke', color).style('stroke-width', 1.6).style('stroke-linejoin', 'round');
  svg.selectAll('circle').data(vals).join('circle').attr('cx', (d, i) => x(i)).attr('cy', y).attr('r', (d, i) => i === vals.length - 1 ? 2.4 : 1.3).style('fill', color);
  return svg.node();
};
dash.draw('region-btns', (el) => {
  const cur = dash.params().region || '';
  el.replaceChildren(...['', ...Object.keys(REGIONS)].map((g) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = g || '전국'; b.setAttribute('aria-pressed', String(g === cur));
    b.onclick = () => dash.setParams({ region: g || null, sido: null, sgg: null });
    return b;
  }));
});
dash.calc('monthly_sel', { inputs: ['monthly'], fn: (monthly) => bySido(monthly) });
dash.calc('pt_grid_sel', { inputs: ['pt_grid'], fn: (pt_grid) => bySido(pt_grid) });
dash.calc('pt_gridm_sel', { inputs: ['pt_gridm'], fn: (pt_gridm) => bySido(pt_gridm) });
dash.calc('pt_hourm_sel', { inputs: ['pt_hourm'], fn: (pt_hourm) => bySido(pt_hourm) });
dash.calc('pt_distm_sel', { inputs: ['pt_distm'], fn: (pt_distm) => bySido(pt_distm) });
dash.calc('emd_sel', { inputs: ['emd'], fn: (emd) => bySido(emd) });
dash.calc('outage_sel', { inputs: ['outage'], fn: (outage) => bySido(outage) });
dash.calc('outage_ioep_sel', { inputs: ['outage_ioep'], fn: (outage_ioep) => bySido(outage_ioep) });
dash.calc('sgg_bnd', { inputs: ['gn_boundary'], fn: (gn_boundary) => fcBySido(gn_boundary) });
dash.calc('emd_bnd', { inputs: ['emd_boundary'], fn: (emd_boundary) => fcBySido(emd_boundary) });
// 시도 드롭다운: 고른 권역(없으면 전국)의 시도를 체크박스로 여러 개 켜고 끔. 맨 위 '전체'는 모두 해제
dash.draw('sido', (el) => {
  const g = dash.data('monthly'), rg = dash.params().region || '';
  if (g.status !== 'ok') { el.replaceChildren(); return; }
  const names = [...new Set(g.data.map((r) => r.sido))].filter((s) => s && (!rg || REGION_OF[s] === rg)).sort((a, b) => a.localeCompare(b, 'ko'));
  const cur = lgSidos();
  const row = (label, on, next) => {
    const l = document.createElement('label'), c = document.createElement('input');
    c.type = 'checkbox'; c.checked = on; c.onchange = () => dash.setParams({ sido: next.join(',') || null, sgg: null });
    l.append(c, label); return l;
  };
  el.replaceChildren(row((rg || '전국') + ' 전체', !cur.length, []), ...names.map((s) => {
    const on = cur.includes(s);
    return row(s, on, on ? cur.filter((x) => x !== s) : names.filter((x) => x === s || cur.includes(x)));
  }));
});
dash.draw('sido-sum', (el) => {
  const ss = lgSidos();
  el.textContent = !ss.length ? (dash.params().region || '전국') + ' 전체' : ss.length > 3 ? ss[0] + ' 외 ' + (ss.length - 1) + '곳' : ss.join('·');
});
// 처음으로: 메뉴·지역·기간·겹쳐 보기 등 모든 선택을 지우고 개요 맨 위로
document.querySelectorAll('#lg-home').forEach((b) => b.addEventListener('click', () => {
  document.querySelectorAll('.dd[open]').forEach((d) => { d.open = false; });
  dash.resetParams(); scrollTo(0, 0);
}));
// 드롭다운 밖을 누르면 닫음
document.addEventListener('click', (ev) => document.querySelectorAll('.dd[open]').forEach((d) => { if (!d.contains(ev.target)) d.open = false; }));
dash.draw('sido-label', (el) => { el.textContent = lgWhere(); });

// 기간 선택(pstart·pend, YYYYMM)은 화면 필터. 비어 있으면 전체 기간
window.perRange = (p) => {
  let s = p.pstart || '000000', e = p.pend || '999999';
  if (s > e) [s, e] = [e, s];
  return [s, e];
};
window.ymLabel = (ym) => ym.slice(0, 4) + '.' + ym.slice(4);
window.inPeriod = (ym, [s, e]) => { ym = String(ym); return ym >= s && ym <= e; };

dash.calc('pt_dist_view', {
  inputs: ['pt_distm_sel'],
  fn: (pt_distm) => {
    const rg = perRange(dash.params()), m = new Map(), keys = ['strikes', 'lt10', 'b10_30', 'b30_50', 'ge50', 'pos', 'sum_ka'];
    for (const r of pt_distm) {
      if (!inPeriod(r.ym, rg)) continue;
      const o = m.get(r.district) || Object.fromEntries([['district', r.district], ['max_ka', 0], ...keys.map((k) => [k, 0])]);
      for (const k of keys) o[k] += Number(r[k]);
      o.max_ka = Math.max(o.max_ka, Number(r.max_ka)); m.set(r.district, o);
    }
    const r1 = (v) => Math.round(v * 10) / 10;
    return [...m.values()].map((o) => ({ district: o.district, strikes: o.strikes, lt10: o.lt10, b10_30: o.b10_30, b30_50: o.b30_50, ge50: o.ge50,
      hi_share: r1((o.b30_50 + o.ge50) / o.strikes * 100), pos_share: r1(o.pos / o.strikes * 100), mean_ka: r1(o.sum_ka / o.strikes), max_ka: o.max_ka }))
      .sort((a, b) => b.strikes - a.strikes);
  }
});

dash.calc('pt_hour_view', {
  inputs: ['pt_hourm_sel'],
  fn: (pt_hourm) => {
    const rg = perRange(dash.params()), c = new Array(24).fill(0);
    for (const r of pt_hourm) if (inPeriod(r.ym, rg)) c[Number(r.hour)] += Number(r.strikes);
    const t = c.reduce((a, b) => a + b, 0);
    return c.map((strikes, hour) => ({ hour, strikes, share: t ? Math.round(strikes / t * 1000) / 10 : 0 }));
  }
});

dash.calc('pt_kpi', {
  inputs: ['pt_dist_view', 'pt_hour_view', 'monthly_sel'],
  fn: (dist, hourly, monthly) => {
    let total = 0, hi = 0, pos = 0, mx = { v: -1, d: '' };
    for (const r of dist) {
      const n = Number(r.strikes); total += n;
      hi += Number(r.b30_50) + Number(r.ge50); pos += n * Number(r.pos_share) / 100;
      if (Number(r.max_ka) > mx.v) mx = { v: Number(r.max_ka), d: r.district };
    }
    const hs = (a, b) => hourly.filter((h) => Number(h.hour) >= a && Number(h.hour) <= b).reduce((s, h) => s + Number(h.strikes), 0);
    const ht = hs(0, 23), r1 = (v) => Math.round(v * 10) / 10;
    const rg = perRange(dash.params());
    const off = monthly.reduce((s, r) => s + (inPeriod(r.ym, rg) ? Number(r.strikes) : 0), 0);
    return [{
      total, ratio: off ? Math.round(total / off * 100) / 100 : null,
      hi_share: total ? r1(hi / total * 100) : 0, pos_share: total ? r1(pos / total * 100) : 0,
      pm_share: ht ? r1(hs(15, 19) / ht * 100) : 0, night_share: ht ? r1(hs(0, 5) / ht * 100) : 0,
      max_label: total ? mx.v + 'kA (' + mx.d + ')' : '—'
    }];
  }
});

window.lgFmt = d3.format(',');
window.lgTip = (el) => {
  const tip = document.createElement('div'); tip.className = 'lg-tip'; tip.hidden = true; el.appendChild(tip);
  return {
    show(ev, title, lines) {
      tip.replaceChildren();
      const t = document.createElement('div'); t.className = 't'; t.textContent = title; tip.appendChild(t);
      for (const l of lines) { const d = document.createElement('div'); d.textContent = l; tip.appendChild(d); }
      tip.hidden = false;
      const [x, y] = d3.pointer(ev, el), w = tip.offsetWidth;
      tip.style.left = Math.max(0, Math.min(el.clientWidth - w, x - w / 2)) + 'px';
      tip.style.top = Math.max(0, y - tip.offsetHeight - 10) + 'px';
    },
    hide() { tip.hidden = true; }
  };
};
window.lgState = (el, src) => {
  if (src.status !== 'loading') el.classList.remove('dash-skeleton');
  if (src.status === 'ok') return true;
  el.replaceChildren();
  if (src.status === 'error') { const p = document.createElement('p'); p.className = 'lg-err'; p.textContent = '데이터를 불러오지 못했습니다.'; el.appendChild(p); }
  else el.textContent = '—';
  return false;
};

const ptText = (field, fmt) => (el) => {
  const k = dash.data('pt_kpi');
  if (!lgState(el, k) || !k.data || !k.data[0]) { if (k.status === 'ok') el.textContent = '—'; return; }
  const v = k.data[0][field];
  el.textContent = v == null ? '—' : fmt ? fmt(v) : String(v);
};
dash.draw('pt-n', ptText('total', (v) => lgFmt(v)));
dash.draw('pt-ratio', ptText('ratio', d3.format('.2f')));
dash.draw('pt-hi', ptText('hi_share', d3.format('.1f')));
dash.draw('pt-max', ptText('max_label'));
dash.draw('pt-pos', ptText('pos_share', d3.format('.1f')));
dash.draw('pt-pm', ptText('pm_share', d3.format('.1f')));
dash.draw('pt-night', ptText('night_share', d3.format('.1f')));

dash.draw('pt-hourly', (el) => {
  const src = dash.data('pt_hour_view');
  if (!lgState(el, src)) return;
  el.replaceChildren();
  const data = src.data.map((d) => ({ hour: Number(d.hour), strikes: Number(d.strikes), share: Number(d.share) }));
  const W = el.clientWidth, H = 240, m = { t: 20, r: 6, b: 24, l: 6 };
  const x = d3.scaleBand().domain(data.map((d) => d.hour)).range([m.l, W - m.r]).padding(0.2);
  const y = d3.scaleLinear().domain([0, d3.max(data, (d) => d.share) || 1]).range([H - m.b, m.t]);
  const svg = d3.select(el).append('svg').attr('width', W).attr('height', H).attr('role', 'img').attr('aria-label', '시각별 낙뢰 비중 막대 차트, 0시부터 23시');
  svg.append('g').attr('transform', `translate(0,${H - m.b})`).call(d3.axisBottom(x).tickValues(data.filter((d) => d.hour % (W < 520 ? 6 : 3) === 0).map((d) => d.hour)).tickFormat((v) => v + '시')).call((g) => g.select('.domain').remove()).call((g) => g.selectAll('line').remove());
  const tip = lgTip(el), pm = (h) => h >= 15 && h <= 19;
  svg.append('g').selectAll('rect').data(data).join('rect')
    .attr('x', (d) => x(d.hour)).attr('width', x.bandwidth()).attr('y', (d) => y(d.share)).attr('height', (d) => y(0) - y(d.share)).attr('rx', 2)
    .style('fill', (d) => pm(d.hour) ? dash.colors[0] : 'var(--cds-chart-muted)')
    .on('pointermove', (ev, d) => tip.show(ev, d.hour + '시대', [lgFmt(d.strikes) + '건', '전체의 ' + d.share + '%']))
    .on('pointerleave', () => tip.hide());
  if (W >= 520) svg.append('g').selectAll('text').data(data.filter((d) => pm(d.hour))).join('text')
    .attr('x', (d) => x(d.hour) + x.bandwidth() / 2).attr('y', (d) => y(d.share) - 5).attr('text-anchor', 'middle')
    .style('fill', 'var(--color-fg)').style('font-size', 'var(--cds-font-size-caption)').style('font-variant-numeric', 'tabular-nums')
    .text((d) => Math.round(d.share) + '%');
});

// 전체 기간이면 기간 지도(per-map) 자리에 연평균 밀도 지도를 그림
window.lgDrawAvgMap = (el) => {
  const src = dash.data('pt_grid_sel'), bnd = dash.data('sgg_bnd');
  if (!lgState(el, src) || bnd.status !== 'ok') { if (bnd.status === 'error') lgState(el, bnd); return; }
  el.replaceChildren();
  const fc = bnd.data;
  const cells = src.data.map((d) => ({ lon: Number(d.lon), lat: Number(d.lat), n: Number(d.strikes) }));
  const W = el.clientWidth, H = Math.max(360, Math.min(520, W * 0.9)), h = 0.025;
  const proj = d3.geoMercator().fitSize([W, H], fc), path = d3.geoPath(proj);
  const svg = d3.select(el).append('svg').attr('width', W).attr('height', H).attr('role', 'img').attr('aria-label', '5km 격자별 연평균 낙뢰 건수 지도');
  lgRegionPick(svg, proj, fc); lgZoom(el, svg, W, H);
  const tip = lgTip(el);
  svg.append('g').selectAll('path').data(fc.features).join('path').attr('d', path)
    .style('fill', lgRegionFill).style('fill-opacity', lgNational() ? 0.3 : 1).style('stroke', 'var(--cds-chart-axis)').style('stroke-width', 0.6)
    .on('pointermove', (ev, f) => tip.show(ev, f.properties.name, ['격자 없는 지점']))
    .on('pointerleave', () => tip.hide());
  // 고정 구간: 격자 연평균 건수 분포(2022.01~2026.11 기준 0.2~86건/년)를 보고 정한 6단계
  const mt = dash.data('monthly_total'), yrs = mt.status === 'ok' && mt.data.length ? mt.data.length / 12 : 1;
  cells.forEach((d) => { d.n = Math.round(d.n / yrs * 10) / 10; });
  const c = d3.scaleThreshold().domain([5, 15, 30, 45, 70]).range(['#ffffb2', '#fed976', '#feb24c', '#fd8d3c', '#f03b20', '#bd0026']);
  const lvl = d3.scaleThreshold().domain([5, 15, 30, 45, 70]).range([1, 2, 3, 4, 5, 6]);
  svg.append('g').selectAll('rect').data(cells).join('rect')
    .each(function (d) {
      const [x0, y0] = proj([d.lon - h, d.lat + h]), [x1, y1] = proj([d.lon + h, d.lat - h]);
      d3.select(this).attr('x', x0).attr('y', y0).attr('width', Math.max(1, x1 - x0)).attr('height', Math.max(1, y1 - y0));
    })
    .style('fill', (d) => c(d.n)).style('stroke', 'var(--color-panel)').style('stroke-width', 0.3)
    .on('pointermove', (ev, d) => tip.show(ev, d.lat.toFixed(3) + '°N, ' + d.lon.toFixed(3) + '°E', [lvl(d.n) + '단계 · 연평균 ' + d.n + '건']))
    .on('pointerleave', () => tip.hide());
  svg.append('g').selectAll('path').data(fc.features).join('path').attr('d', path)
    .style('fill', 'none').style('stroke', 'var(--color-fg-muted)').style('stroke-width', 0.5).style('pointer-events', 'none');
};

dash.draw('int-table', (tb) => {
  const src = dash.data('pt_dist_view');
  tb.replaceChildren();
  if (src.status !== 'ok') return;
  for (const d of [...src.data].sort((a, b) => Number(b.hi_share) - Number(a.hi_share))) {
    const tr = document.createElement('tr'); tr.dataset.key = d.district;
    const cell = (v, l) => { const td = document.createElement('td'); if (l) td.className = 'l'; td.textContent = v; tr.appendChild(td); return td; };
    cell(d.district, true); cell(d3.format('.1f')(d.hi_share)); cell(lgFmt(d.strikes));
    cell(lgFmt(d.lt10)); cell(lgFmt(d.b10_30)); cell(lgFmt(d.b30_50)); cell(lgFmt(d.ge50));
    cell(d3.format('.1f')(d.pos_share)); cell(d3.format('.1f')(d.mean_ka)); cell(d3.format('.1f')(d.max_ka));
    tb.appendChild(tr);
  }
});

const GRADE_CUT = [6, 14];
const W = { dens: 40, peak: 30, repeat: 30 };

dash.calc('monthly_total', {
  inputs: ['monthly_sel'],
  fn: (monthly) => {
    const m = new Map();
    for (const r of monthly) { const k = String(r.ym); m.set(k, (m.get(k) || 0) + Number(r.strikes)); }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]))
      .map(([ym, strikes]) => ({ ym, label: ym.slice(0, 4) + '.' + ym.slice(4), strikes }));
  }
});

dash.calc('season', {
  inputs: ['monthly_sel'],
  fn: (monthly) => {
    const m = new Map(); let tot = 0;
    for (let i = 1; i <= 12; i++) m.set(i, 0);
    for (const r of monthly) { const n = Number(r.strikes); m.set(Number(r.month), m.get(Number(r.month)) + n); tot += n; }
    return [...m.entries()].map(([month, strikes]) => ({ month, label: month + '월', strikes, share: tot ? Math.round(strikes / tot * 1000) / 10 : 0 }));
  }
});

dash.calc('district_risk', {
  inputs: ['monthly_sel', 'areas'],
  fn: (monthly, areas) => {
    const area = new Map(areas.map((a) => [String(a.cd), Number(a.area_km2)]));
    const years = [...new Set(monthly.map((r) => String(r.year)))].sort();
    const by = new Map();
    for (const r of monthly) {
      const cd = String(r.cd), n = Number(r.strikes);
      if (!by.has(cd)) by.set(cd, { cd, name: r.name, area_km2: area.get(cd), total: 0, byYear: {}, peak_n: -1, peak_ym: '' });
      const o = by.get(cd);
      o.total += n; o.byYear[r.year] = (o.byYear[r.year] || 0) + n;
      if (n > o.peak_n) { o.peak_n = n; o.peak_ym = String(r.ym); }
    }
    const list = [...by.values()];
    const pct = (vals) => vals.map((v) => (vals.filter((x) => x < v).length + (vals.filter((x) => x === v).length + 1) / 2) / vals.length);
    const median = (a) => { const s = [...a].sort((x, y) => x - y), h = s.length / 2; return s.length % 2 ? s[Math.floor(h)] : (s[h - 1] + s[h]) / 2; };
    const nYears = new Set(monthly.map((r) => String(r.ym))).size / 12; // 덜 찬 해가 있어도 개월 수로 연환산
    list.forEach((o) => { o.dens = o.total / nYears / o.area_km2; o.peak_dens = o.peak_n / o.area_km2; o.repeat_years = 0; });
    for (const y of years) {
      const d = list.map((o) => (o.byYear[y] || 0) / o.area_km2), med = median(d);
      list.forEach((o, i) => { if (d[i] > med) o.repeat_years += 1; });
    }
    const dp = pct(list.map((o) => o.dens)), pp = pct(list.map((o) => o.peak_dens));
    list.forEach((o, i) => { o.score = Math.round((dp[i] * W.dens + pp[i] * W.peak + o.repeat_years / years.length * W.repeat) * 10) / 10; });
    list.sort((a, b) => b.score - a.score || b.dens - a.dens);
    const cut = GRADE_CUT.map((c) => Math.round(list.length * c / 22)); // 경남 22곳 기준 6·14위를 비율로
    return list.map((o, i) => ({
      rank: i + 1, cd: o.cd, name: o.name,
      grade: i + 1 <= cut[0] ? '위험' : i + 1 <= cut[1] ? '주의' : '관심',
      score: o.score, dens: Math.round(o.dens * 100) / 100, total: o.total,
      year_list: years.map((y) => y + ' ' + d3.format(',')(o.byYear[y] || 0)).join(' · '), by_year: years.map((y) => o.byYear[y] || 0),
      peak_label: o.peak_ym.slice(0, 4) + '.' + o.peak_ym.slice(4), peak_n: o.peak_n, repeat_years: o.repeat_years, n_years: years.length
    }));
  }
});

dash.calc('kpi', {
  inputs: ['monthly_sel', 'district_risk'],
  fn: (monthly, district_risk) => {
    let total = 0, summer = 0; const y = {}, ym = new Map();
    for (const r of monthly) {
      const n = Number(r.strikes); total += n;
      if (Number(r.month) >= 7 && Number(r.month) <= 9) summer += n;
      y[r.year] = (y[r.year] || 0) + n; ym.set(String(r.ym), (ym.get(String(r.ym)) || 0) + n);
    }
    let pk = ['', -1]; for (const e of ym) if (e[1] > pk[1]) pk = e;
    const danger = district_risk.filter((d) => d.grade === '위험');
    return [{
      total,
      year_list: Object.keys(y).sort().map((k) => k + ' ' + d3.format(',')(y[k])).join(' · '),
      range_label: (() => { const ks = [...ym.keys()].sort(); return ks.length ? ks[0].slice(0, 4) + '.' + ks[0].slice(4) + ' ~ ' + ks[ks.length - 1].slice(0, 4) + '.' + ks[ks.length - 1].slice(4) + ' (' + ks.length + '개월)' : '—'; })(),
      summer_share: total ? Math.round(summer / total * 1000) / 10 : 0,
      peak_label: pk[0].slice(0, 4) + '년 ' + Number(pk[0].slice(4)) + '월', peak_n: pk[1],
      peak_share: total ? Math.round(pk[1] / total * 1000) / 10 : 0,
      danger_count: danger.length, top3: danger.slice(0, 3).map((d) => d.name).join(', '), n_sgg: district_risk.length
    }];
  }
});

const kpiText = (field, fmt) => (el) => {
  const k = dash.data('kpi');
  if (!lgState(el, k) || !k.data || !k.data[0]) { if (k.status === 'ok') el.textContent = '—'; return; }
  const v = k.data[0][field];
  el.textContent = fmt ? fmt(v) : String(v);
};
const num = (v) => lgFmt(v);
const pct1 = (v) => d3.format('.1f')(v);
dash.draw('lede-total', kpiText('total', num));
dash.draw('lede-share', kpiText('summer_share', pct1));
dash.draw('lede-top', kpiText('top3'));
dash.draw('lede-n', kpiText('danger_count'));
dash.draw('k-total', kpiText('total', num));
dash.draw('k-years', kpiText('year_list'));
dash.draw('k-range', kpiText('range_label'));
dash.draw('k-share', kpiText('summer_share', pct1));
dash.draw('k-peak', kpiText('peak_label'));
dash.draw('k-peakn', kpiText('peak_n', num));
dash.draw('k-peaksh', kpiText('peak_share', pct1));
dash.draw('k-danger', kpiText('danger_count'));
dash.draw('k-nsgg', kpiText('n_sgg'));

dash.draw('trend', (el) => {
  const src = dash.data('monthly_total');
  if (!lgState(el, src)) return;
  el.replaceChildren();
  const data = src.data, W = el.clientWidth, H = 240, m = { t: 10, r: 8, b: 26, l: 48 };
  const x = d3.scaleBand().domain(data.map((d) => d.ym)).range([m.l, W - m.r]).padding(0.15);
  const y = d3.scaleLinear().domain([0, d3.max(data, (d) => d.strikes) || 1]).nice().range([H - m.b, m.t]);
  const svg = d3.select(el).append('svg').attr('width', W).attr('height', H).attr('role', 'img').attr('aria-label', '분석 기간 월별 낙뢰 건수 막대 차트');
  svg.append('g').attr('class', 'grid').attr('transform', `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(4).tickSize(-(W - m.l - m.r)).tickFormat('')).call((g) => g.select('.domain').remove());
  svg.append('g').attr('transform', `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(4).tickFormat(d3.format('~s'))).call((g) => g.select('.domain').remove());
  const step = W < 520 ? 12 : 6;
  svg.append('g').attr('transform', `translate(0,${H - m.b})`).call(d3.axisBottom(x).tickValues(data.filter((d, i) => i % step === 0).map((d) => d.ym)).tickFormat((v) => v.slice(2, 4) + '.' + v.slice(4)));
  const tip = lgTip(el);
  svg.append('g').selectAll('rect').data(data).join('rect')
    .attr('x', (d) => x(d.ym)).attr('width', x.bandwidth()).attr('y', (d) => y(d.strikes)).attr('height', (d) => y(0) - y(d.strikes))
    .attr('rx', 1).style('fill', (d) => { const mo = Number(d.ym.slice(4)); return mo >= 7 && mo <= 9 ? dash.colors[0] : 'var(--cds-chart-muted)'; })
    .on('pointermove', (ev, d) => tip.show(ev, d.label, [lgFmt(d.strikes) + '건']))
    .on('pointerleave', () => tip.hide());
});

dash.draw('season', (el) => {
  const src = dash.data('season');
  if (!lgState(el, src)) return;
  el.replaceChildren();
  const data = src.data, W = el.clientWidth, H = 240, m = { t: 22, r: 6, b: 24, l: 6 };
  const x = d3.scaleBand().domain(data.map((d) => d.month)).range([m.l, W - m.r]).padding(0.2);
  const y = d3.scaleLinear().domain([0, d3.max(data, (d) => d.strikes) || 1]).range([H - m.b, m.t]);
  const svg = d3.select(el).append('svg').attr('width', W).attr('height', H).attr('role', 'img').attr('aria-label', '월별 전체 기간 누적 낙뢰 건수와 비중');
  svg.append('g').attr('transform', `translate(0,${H - m.b})`).call(d3.axisBottom(x).tickFormat((v) => v + '월')).call((g) => g.select('.domain').remove()).call((g) => g.selectAll('line').remove());
  const tip = lgTip(el);
  svg.append('g').selectAll('rect').data(data).join('rect')
    .attr('x', (d) => x(d.month)).attr('width', x.bandwidth()).attr('y', (d) => y(d.strikes)).attr('height', (d) => y(0) - y(d.strikes)).attr('rx', 2)
    .style('fill', (d) => d.month >= 7 && d.month <= 9 ? dash.colors[0] : 'var(--cds-chart-muted)')
    .on('pointermove', (ev, d) => tip.show(ev, d.label, [lgFmt(d.strikes) + '건', '전체의 ' + d.share + '%']))
    .on('pointerleave', () => tip.hide());
  svg.append('g').selectAll('text').data(data.filter((d) => d.share >= 1)).join('text')
    .attr('x', (d) => x(d.month) + x.bandwidth() / 2).attr('y', (d) => y(d.strikes) - 5).attr('text-anchor', 'middle')
    .style('fill', 'var(--color-fg)').style('font-size', 'var(--cds-font-size-caption)').style('font-variant-numeric', 'tabular-nums')
    .text((d) => Math.round(d.share) + '%');
});

// 시군구 등급: 도넛 조각·등급 버튼을 누르면 grade 파라미터로 목록을 거름
const GRADES = ['위험', '주의', '관심'];
const GRADE_COL = { '위험': 'var(--color-bad)', '주의': 'var(--color-warn)', '관심': 'var(--cds-chart-muted)' };
const gradeEmd = () => dash.params().gu === 'emd'; // 위험 등급 화면 단위: 읍면동(emd_risk) 또는 시군구(district_risk)
const gradeSrc = () => dash.data(gradeEmd() ? 'emd_risk' : 'district_risk'), gradeUnit = () => gradeEmd() ? '읍면동' : '시군구';
const pickGrade = (g) => dash.setParams({ grade: dash.params().grade === g ? null : g });
const gradeCounts = (rows) => GRADES.map((g) => ({ grade: g, n: rows.filter((d) => d.grade === g).length }));
dash.draw('grade-pie', (el) => {
  const src = gradeSrc();
  if (!lgState(el, src)) return;
  el.replaceChildren();
  const data = gradeCounts(src.data), tot = src.data.length, sel = dash.params().grade || '';
  const S = Math.min(240, el.clientWidth), R = S / 2, svg = d3.select(el).append('svg').attr('width', el.clientWidth).attr('height', S)
    .attr('role', 'img').attr('aria-label', '등급별 ' + gradeUnit() + ' 수 도넛 차트: ' + data.map((d) => d.grade + ' ' + d.n + '곳').join(', '));
  const g = svg.append('g').attr('transform', `translate(${el.clientWidth / 2},${R})`);
  const arcs = d3.pie().sort(null).value((d) => d.n).padAngle(0.015)(data), arc = d3.arc().innerRadius(R * 0.62).outerRadius((d) => R - (d.data.grade === sel ? 0 : 8));
  const tip = lgTip(el);
  g.selectAll('path').data(arcs).join('path').attr('d', arc).style('fill', (d) => GRADE_COL[d.data.grade]).style('cursor', 'pointer')
    .style('opacity', (d) => !sel || d.data.grade === sel ? 1 : 0.35)
    .on('click', (ev, d) => pickGrade(d.data.grade))
    .on('pointermove', (ev, d) => tip.show(ev, d.data.grade, [d.data.n + '곳 (' + Math.round(d.data.n / tot * 100) + '%)', '누르면 목록 거르기']))
    .on('pointerleave', () => tip.hide());
  const c = sel ? data.find((d) => d.grade === sel) : { grade: '전체', n: tot };
  g.append('text').attr('text-anchor', 'middle').attr('dy', '-0.1em').style('font-size', '34px').style('font-weight', 700).style('fill', sel ? GRADE_COL[sel] : 'var(--color-fg)').style('font-variant-numeric', 'tabular-nums').text(c.n);
  g.append('text').attr('text-anchor', 'middle').attr('dy', '1.4em').style('font-size', '13px').style('fill', 'var(--color-fg-muted)').text(c.grade + ' ' + gradeUnit());
});
dash.draw('grade-keys', (el) => {
  const src = gradeSrc();
  if (src.status !== 'ok') return;
  const tot = src.data.length, sel = dash.params().grade || '';
  el.replaceChildren(...gradeCounts(src.data).map((d) => {
    const b = document.createElement('button'), i = document.createElement('i'), t = document.createElement('span'), n = document.createElement('small');
    b.type = 'button'; b.setAttribute('aria-pressed', String(d.grade === sel)); b.style.color = d.grade === sel ? GRADE_COL[d.grade] : '';
    i.style.background = GRADE_COL[d.grade]; t.textContent = d.grade; t.style.color = 'var(--color-fg)';
    n.textContent = d.n + '곳 · ' + Math.round(d.n / tot * 100) + '%';
    b.append(i, t, n); b.onclick = () => pickGrade(d.grade); return b;
  }));
});
dash.draw('grade-title', (el) => {
  const g = dash.params().grade, where = lgWhere();
  el.textContent = g ? where + ' ' + g + ' 등급 ' + gradeUnit() : where + ' ' + gradeUnit() + ' 전체';
});
dash.draw('grade-unit', (el) => {
  el.replaceChildren(...[[null, '시군구'], ['emd', '읍면동']].map(([v, t]) => {
    const b = document.createElement('button'); b.type = 'button'; b.textContent = t;
    b.setAttribute('aria-pressed', String((dash.params().gu || null) === v));
    b.onclick = () => dash.setParams({ gu: v, grade: null }); return b;
  }));
});
dash.draw('grade-cap', (el) => {
  el.textContent = gradeEmd()
    ? `등급 기준은 "읍면동 위험" 메뉴와 같습니다. 고강도(30kA 이상) 낙뢰 밀도(회/km²·년)에 작은 동 보정(시군구 평균을 ${EMD_PRIOR_KM2}km²만큼 섞음)을 넣어, 선택 지역 안 상위 ${EMD_CUT[0] * 100}% 위험, ${EMD_CUT[1] * 100}%까지 주의. 위쪽 기간 선택을 따릅니다.`
    : '종합 점수 = 낙뢰밀도 40 + 최대월 밀도 30 + 연도별 반복성 30. 낙뢰밀도는 연평균 건수 ÷ 면적(회/km²·년), 반복성은 그 해 밀도가 선택 지역 중앙값을 넘은 연수. 추세선은 연도별 건수입니다.';
});
dash.draw('grade-head', (el) => {
  const cols = gradeEmd() ? ['순위', '읍면동', '등급', '고강도 밀도', '고강도', '50kA 이상', '전체 낙뢰', '최대 kA']
    : ['순위', '시군구', '등급', '점수', '낙뢰밀도', '기간 합계', '연도별 추세', '최다 월', '반복성'];
  const tr = document.createElement('tr');
  for (const c of cols) { const th = document.createElement('th'); th.textContent = c; if (['시군구', '읍면동', '등급', '연도별 추세', '최다 월'].includes(c)) th.className = 'l'; tr.appendChild(th); }
  el.replaceChildren(tr);
});
dash.draw('table', (tb) => {
  const src = gradeSrc();
  tb.replaceChildren();
  if (src.status !== 'ok') return;
  const cls = { '위험': 'g1', '주의': 'g2', '관심': 'g3' }, g = dash.params().grade;
  if (gradeEmd()) {
    for (const d of g ? src.data.filter((r) => r.grade === g) : src.data) {
      const tr = document.createElement('tr');
      const cell = (v, l) => { const td = document.createElement('td'); if (l) td.className = 'l'; td.textContent = v; tr.appendChild(td); return td; };
      cell(String(d.rank)); cell(d.key, true);
      const p = document.createElement('span'); p.className = 'lg-pill ' + cls[d.grade]; p.textContent = d.grade; cell('', true).appendChild(p);
      cell(d3.format('.3f')(d.hi_dens_adj)); cell(lgFmt(d.hi)); cell(lgFmt(d.ge50)); cell(lgFmt(d.strikes)); cell(d.max_ka ? d3.format('.1f')(d.max_ka) : '—');
      tb.appendChild(tr);
    }
    return;
  }
  for (const d of g ? src.data.filter((r) => r.grade === g) : src.data) {
    const tr = document.createElement('tr');
    const cell = (v, l) => { const td = document.createElement('td'); if (l) td.className = 'l'; td.textContent = v; tr.appendChild(td); return td; };
    cell(String(d.rank)); cell(d.name, true);
    const gtd = cell('', true); const p = document.createElement('span'); p.className = 'lg-pill ' + cls[d.grade]; p.textContent = d.grade; gtd.appendChild(p);
    cell(String(d.score)); cell(d3.format('.2f')(d.dens)); cell(lgFmt(d.total));
    const sp = cell('', true); sp.title = d.year_list; sp.setAttribute('aria-label', '연도별 건수 ' + d.year_list);
    sp.appendChild(lgSpark(d.by_year, 96, 24, d.grade === '관심' ? 'var(--color-fg-muted)' : GRADE_COL[d.grade]));
    cell(d.peak_label + ' (' + lgFmt(d.peak_n) + ')', true); cell(d.repeat_years + '/' + d.n_years);
    tb.appendChild(tr);
  }
});
dash.draw('k-spark', (el) => {
  const src = dash.data('monthly_total');
  if (!lgState(el, src)) return;
  const by = d3.rollups(src.data, (v) => d3.sum(v, (d) => d.strikes), (d) => d.ym.slice(0, 4));
  const wrap = document.createElement('div'); wrap.style.cssText = 'display:flex;align-items:center;gap:8px;font-size:12px;color:var(--color-fg-muted)';
  wrap.title = by.map(([y, n]) => y + ' ' + lgFmt(n)).join(', ');
  const t = document.createElement('span'); t.textContent = by.length ? by[0][0] + '~' + by[by.length - 1][0] : '';
  wrap.append(lgSpark(by.map((d) => d[1]), 110, 28, dash.colors[0]), t);
  el.replaceChildren(wrap);
});

dash.calc('pt_month_total', {
  inputs: ['pt_gridm_sel', 'monthly_total'],
  fn: (pt_gridm, monthly_total) => {
    const m = new Map();
    for (const r of pt_gridm) m.set(String(r.ym), (m.get(String(r.ym)) || 0) + Number(r.strikes));
    return monthly_total.map((r) => ({ ym: r.ym, label: r.label, strikes: m.get(r.ym) || 0 }));
  }
});

dash.calc('pt_period', {
  inputs: ['pt_gridm_sel'],
  fn: (pt_gridm) => {
    const [s, e] = perRange(dash.params()), m = new Map();
    for (const r of pt_gridm) {
      const ym = String(r.ym); if (ym < s || ym > e) continue;
      const k = r.lon + ',' + r.lat; m.set(k, (m.get(k) || 0) + Number(r.strikes));
    }
    return [...m.entries()].map(([k, strikes]) => { const [lon, lat] = k.split(',').map(Number); return { lon, lat, strikes }; });
  }
});

dash.calc('per_kpi', {
  inputs: ['pt_period', 'monthly_sel'],
  fn: (pt_period, monthly) => {
    const [s, e] = perRange(dash.params()), by = new Map(); let official = 0;
    for (const r of monthly) {
      const ym = String(r.ym); if (ym < s || ym > e) continue;
      const n = Number(r.strikes); official += n; by.set(r.name, (by.get(r.name) || 0) + n);
    }
    const top = [...by.entries()].filter((x) => x[1] > 0).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, v]) => k + ' ' + d3.format(',')(v));
    const p = dash.params();
    const all = monthly.map((r) => String(r.ym)).sort();
    const label = !p.pstart && !p.pend ? '전체 기간 (' + ymLabel(all[0] || '') + '~' + ymLabel(all[all.length - 1] || '') + ')' : s === e ? ymLabel(s) : ymLabel(s) + ' ~ ' + ymLabel(e);
    return [{ label, points: pt_period.reduce((a, r) => a + r.strikes, 0), cells: pt_period.length, official, top3: top.length ? top.join(', ') : '없음' }];
  }
});

document.querySelectorAll('#per-reset').forEach((b) => b.addEventListener('click', () => dash.setParams({ pstart: null, pend: null })));

const perSelect = (which) => (sel) => {
  const g = dash.data('pt_month_total');
  const rows = g.status === 'ok' ? g.data : [];
  sel.replaceChildren(...rows.map((r) => new Option(r.label, r.ym)));
  if (!rows.length) return;
  const [s, e] = perRange(dash.params());
  sel.value = which === 'start' ? (s === '000000' ? rows[0].ym : s) : (e === '999999' ? rows[rows.length - 1].ym : e);
  sel.onchange = () => dash.setParams(which === 'start' ? { pstart: sel.value } : { pend: sel.value });
};
dash.draw('per-start', perSelect('start'));
dash.draw('per-end', perSelect('end'));

const perText = (field, fmt) => (el) => {
  const k = dash.data('per_kpi');
  if (!lgState(el, k) || !k.data || !k.data[0]) return;
  const v = k.data[0][field];
  el.textContent = fmt ? fmt(v) : String(v);
};
dash.draw('per-label', perText('label'));
dash.draw('per-pts', perText('points', (v) => lgFmt(v)));
dash.draw('per-cells', perText('cells', (v) => lgFmt(v)));
dash.draw('per-off', perText('official', (v) => lgFmt(v)));
dash.draw('per-top', perText('top3'));

dash.draw('per-bars', (el) => {
  const src = dash.data('pt_month_total');
  if (!lgState(el, src)) return;
  el.replaceChildren();
  const data = src.data, W = el.clientWidth, H = 160, m = { t: 8, r: 6, b: 22, l: 40 };
  const [s, e] = perRange(dash.params()), inR = (d) => d.ym >= s && d.ym <= e;
  const x = d3.scaleBand().domain(data.map((d) => d.ym)).range([m.l, W - m.r]).padding(0.15);
  const y = d3.scaleLinear().domain([0, d3.max(data, (d) => d.strikes) || 1]).nice().range([H - m.b, m.t]);
  const svg = d3.select(el).append('svg').attr('width', W).attr('height', H).attr('role', 'img').attr('aria-label', '월별 개별 관측 낙뢰 건수 막대, 누르면 그 달을 선택');
  svg.append('g').attr('transform', `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(3).tickFormat(d3.format('~s'))).call((g) => g.select('.domain').remove());
  const step = W < 520 ? 12 : 6;
  svg.append('g').attr('transform', `translate(0,${H - m.b})`).call(d3.axisBottom(x).tickValues(data.filter((d, i) => i % step === 0).map((d) => d.ym)).tickFormat((v) => v.slice(2, 4) + '.' + v.slice(4)));
  const tip = lgTip(el);
  svg.append('g').selectAll('rect').data(data).join('rect')
    .attr('x', (d) => x(d.ym)).attr('width', x.bandwidth()).attr('y', (d) => y(d.strikes)).attr('height', (d) => Math.max(1, y(0) - y(d.strikes))).attr('rx', 1)
    .style('fill', (d) => inR(d) ? dash.colors[0] : 'var(--cds-chart-muted)').style('cursor', 'pointer')
    .on('click', (ev, d) => dash.setParams({ pstart: d.ym, pend: d.ym }))
    .on('pointermove', (ev, d) => tip.show(ev, d.label, [lgFmt(d.strikes) + '건 (개별 관측)', '누르면 이 달만 보기']))
    .on('pointerleave', () => tip.hide());
});

const lgFullPeriod = () => !dash.params().pstart && !dash.params().pend;
dash.draw('per-legend', (el) => {
  const cols = ['#ffffb2', '#fed976', '#feb24c', '#fd8d3c', '#f03b20', '#bd0026'];
  const [head, labels] = lgFullPeriod()
    ? ['전체 기간 5km 격자 연평균 밀도:', ['1단계 연 5건 미만', '2단계 5~15', '3단계 15~30', '4단계 30~45', '5단계 45~70', '6단계 연 70건 이상']]
    : ['선택 기간 5km 격자 건수:', ['1~4건', '5~9', '10~24', '25~49', '50~99', '100건 이상']];
  const h = document.createElement('span'); h.textContent = head;
  el.replaceChildren(h, ...labels.map((t, i) => {
    const s = document.createElement('span'), sw = document.createElement('i');
    sw.className = 'lg-sw'; sw.style.background = cols[i]; s.append(sw, t); return s;
  }));
});
dash.draw('per-map', (el) => {
  if (lgFullPeriod()) return lgDrawAvgMap(el);
  const src = dash.data('pt_period'), bnd = dash.data('sgg_bnd');
  if (!lgState(el, src) || bnd.status !== 'ok') { if (bnd.status === 'error') lgState(el, bnd); return; }
  el.replaceChildren();
  const fc = bnd.data;
  const W = el.clientWidth, H = Math.max(360, Math.min(520, W * 0.9)), h = 0.025;
  const proj = d3.geoMercator().fitSize([W, H], fc), path = d3.geoPath(proj);
  const svg = d3.select(el).append('svg').attr('width', W).attr('height', H).attr('role', 'img').attr('aria-label', '선택 기간 5km 격자 낙뢰 건수 지도');
  lgRegionPick(svg, proj, fc); lgZoom(el, svg, W, H);
  const tip = lgTip(el);
  svg.append('g').selectAll('path').data(fc.features).join('path').attr('d', path)
    .style('fill', lgRegionFill).style('fill-opacity', lgNational() ? 0.3 : 1).style('stroke', 'var(--cds-chart-axis)').style('stroke-width', 0.6)
    .on('pointermove', (ev, f) => tip.show(ev, f.properties.name, ['이 기간 낙뢰 없음']))
    .on('pointerleave', () => tip.hide());
  const c = d3.scaleThreshold().domain([5, 10, 25, 50, 100]).range(['#ffffb2', '#fed976', '#feb24c', '#fd8d3c', '#f03b20', '#bd0026']);
  svg.append('g').selectAll('rect').data(src.data).join('rect')
    .each(function (d) {
      const [x0, y0] = proj([d.lon - h, d.lat + h]), [x1, y1] = proj([d.lon + h, d.lat - h]);
      d3.select(this).attr('x', x0).attr('y', y0).attr('width', Math.max(1, x1 - x0)).attr('height', Math.max(1, y1 - y0));
    })
    .style('fill', (d) => c(d.strikes)).style('stroke', 'var(--color-panel)').style('stroke-width', 0.3)
    .on('pointermove', (ev, d) => tip.show(ev, d.lat.toFixed(3) + '°N, ' + d.lon.toFixed(3) + '°E', [lgFmt(d.strikes) + '건 (선택 기간)']))
    .on('pointerleave', () => tip.hide());
  svg.append('g').selectAll('path').data(fc.features).join('path').attr('d', path)
    .style('fill', 'none').style('stroke', 'var(--color-fg-muted)').style('stroke-width', 0.5).style('pointer-events', 'none');
  if (!src.data.length) svg.append('text').attr('x', W / 2).attr('y', 24).attr('text-anchor', 'middle').style('fill', 'var(--color-fg-muted)').style('font-size', 'var(--cds-font-size-caption)').text('이 기간에는 ' + (lgWhere()) + ' 낙뢰가 없습니다.');
});

dash.calc('out_kpi', {
  inputs: ['outage_sel'],
  fn: (outage) => [{ events: outage.length, linked: outage.filter((r) => r.linkage === '근접 동시').length, wide: outage.filter((r) => r.linkage === '시기 유사').length }]
});
dash.calc('io_kpi', {
  inputs: ['outage_ioep_sel'],
  fn: (rows) => [{ events: rows.length, covered: rows.filter((r) => r.linkage !== '관측 없음').length,
    linked: rows.filter((r) => r.linkage === '근접 동시').length, wide: rows.filter((r) => r.linkage === '시기 유사').length }]
});
const kpiNum = (src, f) => (el) => { const k = dash.data(src); if (lgState(el, k) && k.data && k.data[0]) el.textContent = lgFmt(k.data[0][f]); };
dash.draw('out-n', kpiNum('out_kpi', 'events'));
dash.draw('out-l', kpiNum('out_kpi', 'linked'));
dash.draw('out-w', kpiNum('out_kpi', 'wide'));
dash.draw('io-n', kpiNum('io_kpi', 'events'));
dash.draw('io-c', kpiNum('io_kpi', 'covered'));
dash.draw('io-l', kpiNum('io_kpi', 'linked'));
dash.draw('io-w', kpiNum('io_kpi', 'wide'));
const linkPill = (td, v) => { const p = document.createElement('span'); p.className = 'lg-pill ' + (v === '근접 동시' ? 'g1' : v === '시기 유사' ? 'g2' : 'g3'); p.textContent = v; td.appendChild(p); };
dash.draw('io-table', (tb) => {
  const src = dash.data('outage_ioep_sel');
  tb.replaceChildren();
  if (src.status !== 'ok') return;
  const rows = src.data.filter((d) => d.linkage === '근접 동시' || d.linkage === '시기 유사')
    .sort((a, b) => String(b.start).localeCompare(String(a.start)));
  for (const d of rows) {
    const tr = document.createElement('tr'); tr.dataset.key = d.start + ' ' + d.zip;
    const cell = (v, l) => { const td = document.createElement('td'); if (l) td.className = 'l'; td.textContent = v; tr.appendChild(td); return td; };
    cell(d.start, true); cell(d.sgg, true); cell(d.emd === d.sgg ? '—' : d.emd, true); linkPill(cell('', true), d.linkage);
    cell(lgFmt(Number(d.households))); cell(d.minutes === '' || d.minutes == null ? '—' : lgFmt(Number(d.minutes)));
    cell(lgFmt(Number(d.strikes_10km))); cell(lgFmt(Number(d.strikes_30km_12h))); cell(Number(d.max_ka) ? d.max_ka : '—');
    tb.appendChild(tr);
  }
  if (!rows.length) { const tr = document.createElement('tr'), td = document.createElement('td'); td.colSpan = 9; td.className = 'l'; td.textContent = '낙뢰와 겹친 정전이 없습니다.'; tr.appendChild(td); tb.appendChild(tr); }
});
dash.draw('out-table', (tb) => {
  const src = dash.data('outage_sel');
  tb.replaceChildren();
  if (src.status !== 'ok') return;
  for (const d of [...src.data].sort((a, b) => String(b.occurred).localeCompare(String(a.occurred)))) {
    const tr = document.createElement('tr'); tr.dataset.key = d.occurred;
    const cell = (v) => { const td = document.createElement('td'); td.textContent = v; tr.appendChild(td); return td; };
    cell(d.occurred); cell(d.sgg); cell(d.emd);
    linkPill(cell(''), d.linkage);
    cell(lgFmt(Number(d.strikes_10km))); cell(lgFmt(Number(d.hi_10km))); cell(Number(d.max_ka) ? d.max_ka : '—'); cell(lgFmt(Number(d.strikes_30km_12h))); cell(d.message);
    tb.appendChild(tr);
  }
});

const EMD_PRIOR_KM2 = 10;    // 작은 동 보정: 시군구 평균 밀도를 10km²만큼 섞음
const EMD_CUT = [0.10, 0.30]; // 선택 지역 순위 상위 10% 위험, 30%까지 주의

dash.calc('emd_risk', {
  inputs: ['emd_sel', 'pt_emdm', 'monthly_total'],
  fn: (emd, pt_emdm, monthly_total) => {
    const first = monthly_total.length ? monthly_total[0].ym : '000001', last = monthly_total.length ? monthly_total[monthly_total.length - 1].ym : '000001';
    const rg = perRange(dash.params()), s0 = rg[0] < first ? first : rg[0], e0 = rg[1] > last ? last : rg[1];
    const months = (Number(e0.slice(0, 4)) - Number(s0.slice(0, 4))) * 12 + Number(e0.slice(4)) - Number(s0.slice(4)) + 1;
    const years = Math.max(1, months) / 12;
    const agg = new Map();
    for (const r of pt_emdm) {
      if (!inPeriod(r.ym, rg)) continue;
      const o = agg.get(String(r.code)) || { strikes: 0, hi: 0, ge50: 0, max_ka: 0 };
      o.strikes += Number(r.strikes); o.hi += Number(r.hi); o.ge50 += Number(r.ge50); o.max_ka = Math.max(o.max_ka, Number(r.max_ka));
      agg.set(String(r.code), o);
    }
    const z = { strikes: 0, hi: 0, ge50: 0, max_ka: 0 }, sg = new Map();
    for (const r of emd) { const s = sg.get(r.sgg) || { hi: 0, area: 0 }; s.hi += (agg.get(String(r.code)) || z).hi; s.area += Number(r.area_km2); sg.set(r.sgg, s); }
    const rows = emd.map((r) => {
      const area = Number(r.area_km2), a = agg.get(String(r.code)) || z, s = sg.get(r.sgg);
      const adj = (a.hi + EMD_PRIOR_KM2 * s.hi / s.area) / (area + EMD_PRIOR_KM2) / years;
      return { key: r.sgg + ' ' + r.emd, sgg: r.sgg, emd: r.emd, hi_dens_adj: Math.round(adj * 1000) / 1000, hi: a.hi, ge50: a.ge50,
        strikes: a.strikes, area_km2: area, max_ka: a.max_ka };
    }).sort((a, b) => b.hi_dens_adj - a.hi_dens_adj || b.hi - a.hi || b.strikes - a.strikes);
    const n = rows.length;
    return rows.map((r, i) => ({ rank: i + 1, ...r, grade: r.hi_dens_adj <= 0 ? '관심' : i < n * EMD_CUT[0] ? '위험' : i < n * EMD_CUT[1] ? '주의' : '관심' }));
  }
});

dash.calc('emd_view', {
  inputs: ['emd_risk'],
  fn: (emd_risk) => { const s = dash.params().sgg || ''; return s ? emd_risk.filter((r) => r.sgg === s) : emd_risk; }
});

dash.calc('emd_kpi', {
  inputs: ['emd_view'],
  fn: (emd_view) => [{ danger: emd_view.filter((r) => r.grade === '위험').length, caution: emd_view.filter((r) => r.grade === '주의').length, count: emd_view.length }]
});

// 읍면동 지도에 겹쳐 볼 정전: 체크박스(ovio 행안부, oval 재난문자, ovlink 낙뢰와 겹친 건만). 선택 지역·기간·시군구를 그대로 따름
const OV_COL = { '근접 동시': '#7a0019', '시기 유사': '#e08a00' };
window.lgOutPts = () => {
  const p = dash.params(), rg = perRange(p), sg = p.sgg || '', out = [];
  const keep = (r, when) => inPeriod(String(when).slice(0, 7).replace('-', ''), rg) && (!sg || String(r.emd_key).startsWith(sg + ' '))
    && (!p.ovlink || r.linkage === '근접 동시' || r.linkage === '시기 유사') && r.lon !== '' && r.lon != null;
  const io = dash.data('outage_ioep_sel'), al = dash.data('outage_sel');
  if (p.ovio && io.status === 'ok') for (const r of io.data) if (keep(r, r.start)) out.push({ kind: 'io', lon: Number(r.lon), lat: Number(r.lat), linkage: r.linkage, emd_key: r.emd_key,
    title: '행안부 정전 · ' + r.start, lines: [r.sgg + ' ' + r.emd, '정전 가구 ' + lgFmt(Number(r.households)) + (r.minutes !== '' ? ' · ' + r.minutes + '분' : ''), '낙뢰 겹침: ' + r.linkage, '10km 낙뢰 ' + r.strikes_10km + '건 · 30km·12h ' + r.strikes_30km_12h + '건'] });
  if (p.oval && al.status === 'ok') for (const r of al.data) if (keep(r, r.occurred)) out.push({ kind: 'al', lon: Number(r.lon), lat: Number(r.lat), linkage: r.linkage, emd_key: r.emd_key,
    title: '재난문자 정전 · ' + r.occurred, lines: [r.sgg + ' ' + r.emd, '낙뢰 겹침: ' + r.linkage, '10km 낙뢰 ' + r.strikes_10km + '건 · 30km·12h ' + r.strikes_30km_12h + '건', String(r.message).slice(0, 40) + '…'] });
  return out;
};
dash.draw('emd-ov', (el) => {
  const p = dash.params();
  const box = (key, text) => {
    const l = document.createElement('label'), c = document.createElement('input');
    c.type = 'checkbox'; c.checked = !!p[key]; c.onchange = () => dash.setParams({ [key]: c.checked ? '1' : null });
    l.append(c, ' ', text); return l;
  };
  const t = document.createElement('span'); t.textContent = '정전 겹쳐 보기:';
  el.replaceChildren(t, box('ovio', '● 행안부 정전정보'), box('oval', '◆ 재난문자 정전'), box('ovlink', '낙뢰와 겹친 건만'));
  const lg = document.createElement('span');
  lg.innerHTML = '<i class="lg-sw" style="background:#7a0019"></i>근접 동시 <i class="lg-sw" style="background:#e08a00;margin-left:6px"></i>시기 유사 <i class="lg-sw" style="background:var(--color-fg);opacity:.45;margin-left:6px"></i>겹침 없음';
  el.appendChild(lg);
});
dash.draw('emd-ov-sum', (el) => {
  const v = dash.data('emd_view'), p = dash.params();
  if (!p.ovio && !p.oval) { el.textContent = '체크하면 선택 지역·기간의 정전 위치를 지도에 겹쳐, 위험·주의 읍면동에 정전이 몰리는지 확인할 수 있습니다.'; return; }
  if (v.status !== 'ok') { el.textContent = '—'; return; }
  const g = new Map(v.data.map((r) => [r.key, r.grade])), pts = lgOutPts().filter((d) => g.has(d.emd_key));
  const area = { '위험': 0, '주의': 0 }; let tot = 0;
  for (const r of v.data) { tot += Number(r.area_km2); if (area[r.grade] != null) area[r.grade] += Number(r.area_km2); }
  const cnt = (gr) => pts.filter((d) => g.get(d.emd_key) === gr).length, pc = (a, b) => b ? Math.round(a / b * 1000) / 10 : 0;
  const n1 = cnt('위험'), n2 = cnt('주의');
  el.textContent = '표시한 정전 ' + lgFmt(pts.length) + '건 중 위험 읍면동 ' + n1 + '건(' + pc(n1, pts.length) + '%), 주의 ' + n2 + '건(' + pc(n2, pts.length) + '%). 면적 비중은 위험 ' + pc(area['위험'], tot) + '%, 주의 ' + pc(area['주의'], tot) + '%로, 정전 비중이 면적 비중보다 크면 등급이 정전 발생과 맞아떨어진다는 뜻입니다.';
});

const EMD_COL = { '위험': 'var(--cds-chart-status-critical)', '주의': 'var(--color-warn)', '관심': 'var(--cds-chart-muted)' };

dash.draw('emd-sgg', (sel) => {
  const g = dash.data('emd_sel');
  const names = g.status === 'ok' ? [...new Set(g.data.map((r) => r.sgg))].sort((a, b) => a.localeCompare(b, 'ko')) : [];
  sel.replaceChildren(new Option('전체 시군구', ''), ...names.map((s) => new Option(s, s)));
  sel.value = dash.params().sgg || '';
  sel.onchange = () => dash.setParams({ sgg: sel.value || null });
});

const emdKpi = (field) => (el) => {
  const k = dash.data('emd_kpi');
  if (!lgState(el, k) || !k.data || !k.data[0]) return;
  el.textContent = String(k.data[0][field]);
};
dash.draw('emd-n1', emdKpi('danger'));
dash.draw('emd-n2', emdKpi('caution'));
dash.draw('emd-n0', emdKpi('count'));

dash.draw('emd-tcap', (el) => {
  const s = dash.params().sgg || '';
  el.textContent = s ? s + ' 읍면동 전체, 노출이 큰 순' : (lgWhere()) + ' 상위 30곳, 노출이 큰 순. 시군구를 고르면 그 지역 읍면동을 모두 보여 줍니다.';
});

dash.draw('emd-table', (tb) => {
  const src = dash.data('emd_view');
  tb.replaceChildren();
  if (src.status !== 'ok') return;
  const cls = { '위험': 'g1', '주의': 'g2', '관심': 'g3' };
  const rows = dash.params().sgg ? src.data : src.data.slice(0, 30);
  for (const d of rows) {
    const tr = document.createElement('tr'); tr.dataset.key = d.key;
    const cell = (v, l) => { const td = document.createElement('td'); if (l) td.className = 'l'; td.textContent = v; tr.appendChild(td); return td; };
    cell(String(d.rank)); cell(d.sgg, true); cell(d.emd, true);
    const gtd = cell('', true); const p = document.createElement('span'); p.className = 'lg-pill ' + cls[d.grade]; p.textContent = d.grade; gtd.appendChild(p);
    cell(d3.format('.3f')(d.hi_dens_adj)); cell(lgFmt(d.hi)); cell(lgFmt(d.ge50)); cell(lgFmt(d.strikes));
    cell(d3.format('.1f')(d.area_km2)); cell(d3.format('.1f')(d.max_ka));
    tb.appendChild(tr);
  }
});

dash.draw('emd-map', (el) => {
  const risk = dash.data('emd_risk'), view = dash.data('emd_view'), bnd = dash.data('emd_bnd'), sgb = dash.data('sgg_bnd');
  for (const s of [risk, view, bnd]) if (s.status !== 'ok') { lgState(el, s); return; }
  el.classList.remove('dash-skeleton');
  el.replaceChildren();
  const fc = bnd.data, by = new Map(risk.data.map((r) => [r.key, r])), sel = new Set(view.data.map((r) => r.key));
  const picked = dash.params().sgg || '';
  const focus = picked ? { type: 'FeatureCollection', features: fc.features.filter((f) => sel.has(f.properties.name)) } : fc;
  const W = el.clientWidth, H = Math.max(360, Math.min(560, W * 0.95));
  const proj = d3.geoMercator().fitSize([W, H], focus.features.length ? focus : fc), path = d3.geoPath(proj);
  const svg = d3.select(el).append('svg').attr('width', W).attr('height', H).attr('role', 'img').attr('aria-label', '읍면동별 고강도 낙뢰 노출 등급 지도');
  lgRegionPick(svg, proj, fc); lgZoom(el, svg, W, H);
  const tip = lgTip(el);
  svg.append('g').selectAll('path').data(fc.features).join('path').attr('d', path)
    .style('fill', (f) => { const r = by.get(f.properties.name); return r ? EMD_COL[r.grade] : 'var(--color-panel)'; })
    .style('fill-opacity', (f) => picked && !sel.has(f.properties.name) ? 0.15 : 0.9)
    .style('stroke', 'var(--color-panel)').style('stroke-width', 0.4)
    .on('pointermove', (ev, f) => { const r = by.get(f.properties.name); tip.show(ev, f.properties.name, r ? [r.grade + ' · ' + r.rank + '위', '고강도 밀도(보정) ' + d3.format('.3f')(r.hi_dens_adj), '30kA+ ' + lgFmt(r.hi) + '건 · 50kA+ ' + lgFmt(r.ge50) + '건'] : ['자료 없음']); })
    .on('pointerleave', () => tip.hide());
  if (sgb.status === 'ok') svg.append('g').selectAll('path').data(sgb.data.features).join('path').attr('d', path)
    .style('fill', 'none').style('stroke', 'var(--color-fg)').style('stroke-width', 0.9).style('pointer-events', 'none');
  const ov = lgOutPts().map((d) => { const [x, y] = proj([d.lon, d.lat]); return { ...d, x, y }; });
  ov.sort((a, b) => (a.linkage in OV_COL) - (b.linkage in OV_COL)); // 겹친 건을 위에
  svg.append('g').selectAll('path').data(ov).join('path').attr('class', 'lg-pt')
    .attr('transform', (d) => `translate(${d.x},${d.y})`)
    .attr('d', (d) => d3.symbol(d.kind === 'io' ? d3.symbolCircle : d3.symbolDiamond, d.kind === 'io' ? 30 : 70)())
    .style('fill', (d) => OV_COL[d.linkage] || 'var(--color-fg)').style('fill-opacity', (d) => OV_COL[d.linkage] ? 0.95 : 0.45)
    .style('stroke', 'var(--color-panel)').style('stroke-width', 0.7)
    .on('pointermove', (ev, d) => tip.show(ev, d.title, d.lines)).on('pointerleave', () => tip.hide());
});

// 지금 상황(live 브랜치 now.json): 전국이면 권역별, 권역이면 시도별, 시도를 고르면 시군구별로 브리핑과 표
const josa = (w, a, b) => { const c = w.charCodeAt(w.length - 1) - 0xac00; return w + (c >= 0 && c < 11172 && c % 28 ? a : b); };
const nowOf = () => { const r = dash.data('now'); return r.status === 'ok' && r.data && r.data.sido ? r.data : null; };
// 여러 지점을 한 줄로: 기온 범위, 가장 흔한 하늘, 강수 형태들, 강수·풍속 최대, 낙뢰 합계, 낙뢰 예보 있는 하위 지역
const nowAgg = (name, members) => {
  const xs = members.map(([, x]) => x), mode = (a) => d3.rollups(a.filter(Boolean), (v) => v.length, (v) => v).sort((p, q) => q[1] - p[1]).map((p) => p[0]);
  const t = d3.extent(xs, (x) => x.temp);
  return { name, sky: mode(xs.map((x) => x.sky))[0] || '', pty: mode(xs.map((x) => x.pty)).join('·'), temp: t[0] === t[1] ? `${t[0]}℃` : `${t[0]}~${t[1]}℃`,
    lo: t[0], hi: t[1], rain: d3.max(xs, (x) => x.rain_mm) || 0, wind: d3.max(xs, (x) => x.wind_max) || 0,
    l1: d3.sum(xs, (x) => x.lgt_1h), l3: d3.sum(xs, (x) => x.lgt_3h),
    lgtAt: members.filter(([, x]) => x.lgt_hours.length).map(([n]) => n.split(' ').pop()),
    lgtHours: [...new Set(xs.flatMap((x) => x.lgt_hours))].sort(),
    wet: members.filter(([, x]) => x.pty).map(([n]) => n.split(' ').pop()), n: members.length };
};
// 하늘·강수 칸: 여러 곳을 묶은 줄은 비 오는 곳만 괄호로("맑음, 비(경남)")
const nowSky = (u) => !u.pty ? u.sky : u.n > 1 && u.wet.length < u.n ? `${u.sky}, ${u.pty}(${list2(u.wet)})` : `${u.sky}·${u.pty}`;
const nowUnits = (d) => {
  const p = dash.params(), ss = lgSidos();
  if (ss.length) {
    const g = Object.entries(d.sgg || {}).filter(([, x]) => ss.includes(x.sido));
    return { level: '시군구', units: g.length ? g.map(([n, x]) => nowAgg(ss.length > 1 ? n : n.split(' ').slice(1).join(' '), [[n, x]])) : ss.map((s) => nowAgg(s, [[s, d.sido[s]]])) };
  }
  if (p.region) return { level: '시도', units: (REGIONS[p.region] || []).filter((s) => d.sido[s]).map((s) => nowAgg(s, [[s, d.sido[s]]])) };
  return { level: '권역', units: Object.entries(REGIONS).map(([g, list]) => nowAgg(g, list.filter((s) => d.sido[s]).map((s) => [s, d.sido[s]]))) };
};
dash.draw('now-ment', (el) => {
  const d = nowOf();
  if (!d) { el.textContent = dash.data('now').status === 'loading' ? '불러오는 중…' : '지금 상황 자료를 아직 받지 못했습니다(매시간 갱신).'; return; }
  const { level, units } = nowUnits(d), list = (a) => a.length > 4 ? a.slice(0, 4).join('·') + ` 외 ${a.length - 4}곳` : a.join('·');
  const all = nowAgg(lgWhere(), units.map((u) => [u.name, { temp: u.lo, sky: u.sky, pty: u.pty, rain_mm: u.rain, wind_max: u.wind, lgt_1h: u.l1, lgt_3h: u.l3, lgt_hours: u.lgtHours }]));
  all.temp = `${d3.min(units, (u) => u.lo)}~${d3.max(units, (u) => u.hi)}℃`;
  const lit = units.filter((u) => u.l3).sort((a, b) => b.l3 - a.l3), wet = units.filter((u) => u.pty), fl = units.filter((u) => u.lgtAt.length), wind = units.filter((u) => u.wind >= 14);
  const parts = [
    `${d.at} 기준 ${josa(lgWhere(), '은', '는')} 대체로 ${all.sky || '—'}, 기온 ${all.temp}입니다.`,
    level === '권역' ? '권역별로는 ' + units.map((u) => `${u.name} ${nowSky(u)} ${u.temp}`).join(', ') + '.' : '',
    all.l3 ? `지난 3시간 낙뢰 ${all.l3.toLocaleString()}건(1시간 ${all.l1.toLocaleString()}건)이 관측됐고 ${list(lit.map((u) => `${u.name} ${u.l3.toLocaleString()}건`))}입니다.` : '지난 3시간 관측된 낙뢰는 없습니다.',
    wet.length ? `앞으로 6시간 ${list(wet.map((u) => u.name))}에 ${wet[0].pty} 예보가 있습니다.` : '앞으로 6시간 강수 예보는 없습니다.',
    fl.length ? `낙뢰 예보: ${list(fl.map((u) => u.n > 1 ? `${u.name}(${list(u.lgtAt)})` : u.name))}, ${all.lgtHours.join(' ')}. 옥외 설비 작업과 고소 작업은 피하고 피뢰·서지 보호 장치를 점검하세요.` : '6시간 안 낙뢰 예보는 없습니다.',
    wind.length ? `강풍(14m/s 이상) 예상: ${list(wind.map((u) => u.name))}.` : ''
  ];
  el.textContent = parts.filter(Boolean).join(' ');
});
dash.draw('now-table', (el) => {
  const d = nowOf(), t = d3.select(el).html('');
  if (!d) return;
  const { level, units } = nowUnits(d);
  t.append('thead').append('tr').selectAll('th').data([level, '하늘·강수', '기온', '6시간 강수', '최대 풍속', '낙뢰 3시간', '낙뢰 예보'])
    .join('th').attr('class', (_, i) => i < 2 ? 'l' : null).text((x) => x);
  t.append('tbody').selectAll('tr').data(units).join('tr').selectAll('td').data((u) => [u.name, nowSky(u), u.temp,
    u.rain ? `${u.rain}mm` : '—', `${u.wind}m/s`, u.l3 ? u.l3.toLocaleString() : '—',
    u.lgtAt.length ? (u.n > 1 ? list2(u.lgtAt) : u.lgtHours.join(' ')) : '—'])
    .join('td').attr('class', (_, i) => i < 2 ? 'l' : null).text((x) => x);
});
const list2 = (a) => a.length > 3 ? a.slice(0, 3).join('·') + ` 외 ${a.length - 3}` : a.join('·');
dash.draw('now-src', (el) => {
  const d = nowOf();
  el.textContent = `기상청 초단기예보(시도는 시도청 소재지, 시군구는 경계 중심 격자, 앞으로 6시간${d ? ', ' + d.base.slice(9, 11) + ':' + d.base.slice(11) + ' 발표' : ''})와 기상청 낙뢰 관측. 권역은 소속 시도를 묶어 기온 범위·가장 흔한 하늘·최대값으로 보여 줌.${d ? ' ' + d.at + ' 갱신' : ''}`;
});

// 지도 카드: 기상청 관측 낙뢰(최근 3시간, now.json pts)와 Windy 레이더를 나란히, 둘 다 고른 지역에 맞춤
const liveH = (W) => Math.round(Math.max(320, Math.min(520, W * 1.05)));
const LIVE_AGE = [[60, '#d7301f', '1시간 이내'], [120, '#fc8d59', '1~2시간 전'], [181, '#fdcc8a', '2~3시간 전']];
dash.draw('now-map', (el) => {
  const bnd = dash.data('sgg_bnd'), all = dash.data('gn_boundary'), d = nowOf();
  if (!lgState(el, bnd) || all.status !== 'ok') return;
  el.replaceChildren();
  // 전국 지도를 그리고 고른 지역으로 확대(줌으로 전국↔지역 오감). 고른 곳 밖은 옅게
  const fc = asFc(all.data), sel = new Set(bnd.data.features.map((f) => f.properties.name)), W = el.clientWidth, H = liveH(W);
  const proj = d3.geoMercator().fitSize([W, H], fc), path = d3.geoPath(proj);
  const svg = d3.select(el).append('svg').attr('width', W).attr('height', H).attr('role', 'img').attr('aria-label', '최근 3시간 기상청 관측 낙뢰 위치 지도');
  lgZoom(el, svg, W, H, lgNational() ? null : path.bounds(bnd.data));
  const tip = lgTip(el);
  svg.append('g').selectAll('path').data(fc.features).join('path').attr('d', path)
    .style('fill', (f) => sel.has(f.properties.name) ? 'var(--color-panel)' : 'var(--color-bg)').style('opacity', (f) => sel.has(f.properties.name) ? 1 : 0.6)
    .style('stroke', 'var(--cds-chart-axis)').style('stroke-width', 0.5)
    .on('pointermove', (ev, f) => tip.show(ev, f.properties.name, [])).on('pointerleave', () => tip.hide());
  const pts = (d ? d.pts || [] : []).map(([lon, lat, ka, age]) => { const [x, y] = proj([lon, lat]); return { lon, lat, ka, age, x, y }; })
    .sort((a, b) => b.age - a.age); // 최근 것을 위에
  const col = (a) => (LIVE_AGE.find(([m]) => a < m) || LIVE_AGE[2])[1];
  svg.append('g').selectAll('circle').data(pts).join('circle').attr('class', 'lg-pt')
    .attr('transform', (p) => `translate(${p.x},${p.y})`).attr('r', (p) => 2 + Math.min(Math.abs(p.ka), 100) / 25)
    .style('fill', (p) => col(p.age)).style('fill-opacity', 0.85).style('stroke', 'var(--color-fg)').style('stroke-width', 0.3)
    .on('pointermove', (ev, p) => tip.show(ev, `${p.age}분 전`, [`${p.ka} kA`, `${p.lat.toFixed(3)}°N, ${p.lon.toFixed(3)}°E`])).on('pointerleave', () => tip.hide());
  const leg = document.createElement('p'); leg.className = 'lg-cap live-leg';
  const nSel = d && d.sgg ? d3.sum(Object.entries(d.sgg), ([n, x]) => sel.has(n) ? x.lgt_3h : 0) : pts.length; // 고른 지역 육지 안 건수
  leg.textContent = !d ? '낙뢰 자료를 아직 받지 못했습니다.' : pts.length
    ? `${d.at} 기준 ${lgWhere()} ${nSel.toLocaleString()}건(지도 전체 ${pts.length.toLocaleString()}건, 바다 포함) · 원 크기 = 강도(kA) · ` : `${d.at} 기준 최근 3시간 관측된 낙뢰가 없습니다.`;
  if (d && pts.length) for (const [, c, t] of LIVE_AGE) { const s = document.createElement('span'); s.className = 'live-dot'; s.style.background = c; leg.append(s, t + ' '); }
  el.appendChild(leg);
});
dash.draw('windy', (el) => {
  const bnd = dash.data('sgg_bnd'), W = el.clientWidth || 480;
  el.style.height = liveH(W) + 'px';
  if (bnd.status !== 'ok') return;
  const [[w, so], [e, n]] = d3.geoBounds(bnd.data), span = Math.max(e - w, (n - so) * 1.3);
  const zoom = Math.max(4, Math.min(10, Math.floor(Math.log2(360 * W / (256 * span))))); // 고른 지역이 화면에 다 들어오는 확대 단계
  const src = 'https://embed.windy.com/embed.html?type=map&location=coordinates&metricRain=mm&metricTemp=%C2%B0C&metricWind=m%2Fs'
    + `&zoom=${zoom}&overlay=radar&product=radar&level=surface&lat=${((so + n) / 2).toFixed(2)}&lon=${((w + e) / 2).toFixed(2)}`;
  if (el.getAttribute('src') !== src) el.setAttribute('src', src); // 같으면 다시 불러오지 않음
});

// 분석 브리핑(개요 맨 위 실시간 카드 다음): 고른 지역의 정전·낙뢰 겹침과 대비 시점
dash.draw('lede-outage', (el) => {
  const a = dash.data('out_kpi'), b = dash.data('io_kpi');
  if (a.status !== 'ok' || b.status !== 'ok') { el.textContent = a.status === 'error' || b.status === 'error' ? '정전 자료를 불러오지 못했습니다.' : '정전 자료 불러오는 중…'; return; }
  const o = a.data[0], i = b.data[0];
  el.textContent = `정전은 재난문자 안내 ${lgFmt(o.events)}건 중 낙뢰와 근접 동시 ${lgFmt(o.linked)}건·시기 유사 ${lgFmt(o.wide)}건, `
    + `행안부 정전정보 ${lgFmt(i.events)}건(낙뢰 관측 구간 ${lgFmt(i.covered)}건) 중 근접 동시 ${lgFmt(i.linked)}건·시기 유사 ${lgFmt(i.wide)}건이었습니다.`;
});
dash.draw('lede-advice', (el) => {
  const k = dash.data('kpi');
  if (k.status !== 'ok' || !k.data[0]) { el.textContent = '—'; return; }
  const x = k.data[0];
  el.textContent = `가장 많이 친 달은 ${x.peak_label}(${lgFmt(x.peak_n)}건)입니다. `
    + (x.danger_count ? `위험 등급 ${x.danger_count}개 시군구(${x.top3} 등)는 낙뢰가 늘기 전인 5~6월에 피뢰·접지·서지 보호 장치 점검을 끝내 두세요.` : '위험 등급 시군구는 없지만 7~9월 전에 피뢰·서지 보호 장치를 점검해 두세요.');
});

// 낙뢰와 정전(개요): 고른 단계 아래로 나눠(전국→권역, 권역→시도, 시도→시군구) 근접 동시 비율을 평상시 기대치와 비교
const linkRows = () => {
  const a = dash.data('outage'), b = dash.data('outage_ioep');
  if (a.status !== 'ok' || b.status !== 'ok') return null;
  return [...a.data, ...b.data].filter((r) => r.linkage !== '관측 없음'); // 낙뢰 관측이 빈 구간은 판단 불가라 뺌
};
const linkStat = (name, rows) => {
  const based = rows.filter((r) => r.base_near != null && r.base_near !== '');
  const obs = rows.filter((r) => r.linkage === '근접 동시').length, exp = based.length ? d3.mean(based, (r) => +r.base_near) : null;
  return { name, n: rows.length, obs, rate: rows.length ? obs / rows.length : 0, exp, lift: exp ? obs / rows.length / exp : null };
};
const linkUnits = (rows) => {
  const p = dash.params(), ss = lgSidos(), grp = (key, names) => names.map((g) => linkStat(g, rows.filter((r) => key(r) === g)));
  if (ss.length) return { level: '시군구', units: d3.groups(rows.filter((r) => ss.includes(r.sido)), (r) => r.sgg).map(([g, rs]) => linkStat(ss.length > 1 ? g : g.split(' ').slice(1).join(' '), rs)).sort((x, y) => y.n - x.n) };
  if (p.region) return { level: '시도', units: grp((r) => r.sido, REGIONS[p.region] || []) };
  return { level: '권역', units: grp((r) => REGION_OF[r.sido], Object.keys(REGIONS)) };
};
const pctS = (v) => v == null ? '—' : d3.format('.1f')(v * 100) + '%';
const liftS = (u) => u.lift == null ? '—' : u.obs < 3 ? '표본 적음' : d3.format('.1f')(u.lift) + '배';
dash.draw('link-ment', (el) => {
  const rows = linkRows();
  if (!rows) { el.textContent = '정전 자료 불러오는 중…'; return; }
  const sel = rows.filter((r) => sidoOk(r.sido)), t = linkStat(lgWhere(), sel), { units } = linkUnits(rows);
  if (!t.n) { el.textContent = `${lgWhere()}에는 낙뢰 관측 구간 안의 정전 기록이 없습니다.`; return; }
  const top = units.filter((u) => u.obs >= 3 && u.lift).sort((x, y) => y.lift - x.lift).slice(0, 3);
  el.textContent = `${lgWhere()} 정전 ${lgFmt(t.n)}건 중 ${lgFmt(t.obs)}건(${pctS(t.rate)})이 낙뢰와 근접 동시였습니다. `
    + (t.exp == null ? '평상시 기대치는 다음 자료 갱신 때부터 표시됩니다.'
      : `같은 장소의 평상시라면 ${pctS(t.exp)}만 겹쳤을 것이라 약 ${d3.format('.1f')(t.lift)}배입니다. `
        + (t.lift >= 1.5 ? '낙뢰가 있을 때 정전이 눈에 띄게 잦았다는 뜻입니다.' : t.lift > 1 ? '낙뢰와의 연관은 약한 편입니다.' : '낙뢰와 뚜렷한 연관은 보이지 않습니다.')
        + (top.length ? ` 연관이 큰 곳은 ${top.map((u) => `${u.name}(${liftS(u)})`).join(', ')}입니다.` : ''));
});
dash.draw('link-table', (el) => {
  const rows = linkRows(), t = d3.select(el).html('');
  if (!rows) return;
  const { level, units } = linkUnits(rows);
  t.append('thead').append('tr').selectAll('th').data([level, '정전', '근접 동시', '비율', '평상시', '배수'])
    .join('th').attr('class', (_, i) => i ? null : 'l').text((x) => x);
  t.append('tbody').selectAll('tr').data(units.filter((u) => u.n)).join('tr').selectAll('td')
    .data((u) => [u.name, lgFmt(u.n), lgFmt(u.obs), pctS(u.rate), pctS(u.exp), liftS(u)])
    .join('td').attr('class', (_, i) => i ? null : 'l').text((x) => x);
});
