import { bindShellLanguage, currentLanguage, locale, toggleLanguage, ui } from './i18n';
import { initAccount } from './account';
import './style.css';
import './motion.css';
import { initMotion } from './motion';
import { initTheme } from './theme';
import shell from './shell.html?raw';
import {
  CATEGORY_LABELS,
  escapeHtml as esc,
  filterItems,
  growthDelta,
  isResource,
  selectEdition,
  validateFeed,
} from './data.mjs';
import type { Category, Feed, Item } from './types';

/** Cloud mode talks to the live API; static mode reads a frozen feed.json snapshot. */
const cloud = import.meta.env.VITE_FEED_URL === '/api/feed';

const paths = {
  arrow: '<path d="M7 17 17 7M7 7h10v10"/>',
  chevron: '<path d="m9 5 7 7-7 7"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>',
  moon: '<path d="M20.8 13.2A9 9 0 0 1 10.8 3.1 9 9 0 1 0 20.8 13.2Z"/>',
  bookmark: '<path d="M6 4h12v17l-6-4-6 4Z"/>',
  star: '<path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1 6.2-5.5-2.9-5.5 2.9 1-6.2L3 9.6l6.2-.9Z"/>',
  code: '<path d="m8 7-5 5 5 5m8-10 5 5-5 5m-3-13-2 16"/>',
  cube: '<path d="m12 3 9 5-9 5-9-5 9-5Zm-9 5v9l9 5 9-5V8m-9 5v9"/>',
  spark: '<path d="m12 3 2.6 6.4L21 12l-6.4 2.6L12 21l-2.6-6.4L3 12l6.4-2.6Z"/>',
  book: '<path d="M12 6c-4-3-8-2-9-1v15c2-2 6-2 9 0 3-2 7-2 9 0V5c-1-1-5-2-9 1Zm0 0v14"/>',
  bolt: '<path d="m13 2-9 12h7l-1 8 10-13h-8Z"/>',
  globe:
    '<circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/>',
  refresh: '<path d="M20 7v5h-5M4 17v-5h5M5.5 7a8 8 0 0 1 13-1L20 9M4 15l1.5 3a8 8 0 0 0 13-1"/>',
  close: '<path d="m6 6 12 12M6 18 18 6"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-10v1"/>',
} as const;
type IconName = keyof typeof paths;
const icon = (name: IconName, cls = '') =>
  '<svg class="icon ' +
  cls +
  '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  paths[name] +
  '</svg>';
const categoryIcons: Record<Category, IconName> = {
  news: 'globe',
  projects: 'code',
  skills: 'bolt',
  models: 'cube',
  tips: 'book',
  apps: 'spark',
  dev: 'code',
};
const labels: Record<Category, string> = CATEGORY_LABELS;
const get = <T extends HTMLElement>(selector: string): T => {
  const el = document.querySelector<T>(selector);
  if (!el) throw new Error('Missing element ' + selector);
  return el;
};
function readStorage(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function writeStorage(key: string, value: string): boolean {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}
function readSaved(): Set<string> {
  try {
    const raw: unknown = JSON.parse(readStorage('signal-saved') || '[]');
    return new Set(
      Array.isArray(raw)
        ? raw.filter((v): v is string => typeof v === 'string').slice(0, 1000)
        : [],
    );
  } catch {
    return new Set();
  }
}
let saved = readSaved();
let feed: Feed | null = null;
let category: Category | 'all' = 'all';
let query = '';
let tag = '';
let chinaOnly = false;
let days = 0;
let sort = 'latest';
let savedOnly = false;
let limit = 12;
let loading = false;
let toastTimeout: ReturnType<typeof setTimeout> | undefined;
let searchTimer: ReturnType<typeof setTimeout> | undefined;
let dateFormat = new Intl.DateTimeFormat(locale(), {
  timeZone: 'Asia/Shanghai',
  month: '2-digit',
  day: '2-digit',
});
let fullDate = new Intl.DateTimeFormat(locale(), {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
let stampTime = new Intl.DateTimeFormat(locale(), {
  timeZone: 'Asia/Shanghai',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});
const dateText = (date: string | null) =>
  date ? dateFormat.format(new Date(date)) : ui('日期未提供');
const stamp = (date: string | null) =>
  date ? fullDate.format(new Date(date)) + ui(' 北京时间') : ui('尚无成功记录');
const metric = (i: Item) =>
  i.metricValue === null
    ? ''
    : compact.format(i.metricValue) +
      ' ' +
      (i.metricLabel === 'stars'
        ? 'stars'
        : i.metricLabel === 'downloads'
          ? 'downloads'
          : i.metricLabel === 'points'
            ? 'points'
            : 'likes');
const SORT_NOTES: Record<string, string> = {
  hot: '热度参考为榜单名次的归一化排序，不代表真实热度或今日增长。',
  growth: '涨星最快按近期 stars 增量排序，仅适用于开源项目；其余内容排在后面。',
};
const logo =
  '<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M6 20h7L21 7h5M6 26h7l8-13h5" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>';
get('#app').innerHTML = shell
  .replaceAll('{{logo}}', logo)
  .replace(/\{\{icon:(\w+)\}\}/g, (_, name: IconName) => icon(name));
bindShellLanguage(document.body);
function renderEditionDate() {
  get('#edition-date').textContent = new Intl.DateTimeFormat(locale(), {
    timeZone: 'Asia/Shanghai',
    month: 'long',
    day: 'numeric',
    weekday: 'long',
  }).format(new Date());
}
renderEditionDate();
const theme = initTheme(toast);
function toast(message: string) {
  get('#toast').textContent = message;
  get('#toast').classList.add('visible');
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => get('#toast').classList.remove('visible'), 2400);
}
function syncSaved() {
  get('#saved-count').textContent = String(saved.size);
  document.querySelectorAll<HTMLButtonElement>('[data-action="saved"]').forEach((b) => {
    b.classList.toggle('active', savedOnly);
    b.setAttribute('aria-pressed', String(savedOnly));
  });
}
function syncSaveButtons(id: string) {
  const active = saved.has(id);
  const title = feed?.items.find((item) => item.id === id)?.title ?? '';
  const label = (active ? ui('取消收藏：') : ui('收藏：')) + title;
  document
    .querySelectorAll<HTMLButtonElement>('[data-action="save"][data-id="' + CSS.escape(id) + '"]')
    .forEach((button) => {
      button.classList.toggle('is-saved', active);
      button.setAttribute('aria-pressed', String(active));
      button.setAttribute('aria-label', label);
    });
}
function renderTabs() {
  get('#categories').innerHTML = [['all', '全部'] as const, ...Object.entries(labels)]
    .map(
      ([key, label]) =>
        '<button class="category-tab ' +
        (category === key ? 'selected' : '') +
        '" data-action="category" data-category="' +
        key +
        '" aria-pressed="' +
        (category === key) +
        '">' +
        (key === 'all' ? '' : icon(categoryIcons[key as Category])) +
        ui(label) +
        '</button>',
    )
    .join('');
}
function saveButton(item: Item) {
  const active = saved.has(item.id);
  return (
    '<button class="save-button ' +
    (active ? 'is-saved' : '') +
    '" data-action="save" data-id="' +
    esc(item.id) +
    '" aria-pressed="' +
    active +
    '" aria-label="' +
    (active ? ui('取消收藏：') : ui('收藏：')) +
    esc(item.title) +
    '">' +
    icon('bookmark') +
    '</button>'
  );
}
function tagButtons(item: Item) {
  return item.tags
    .slice(0, 4)
    .map(
      (t) =>
        '<button class="topic-tag" data-action="tag" data-tag="' +
        esc(t) +
        '" aria-pressed="' +
        (tag === t) +
        ui('" title="筛选标签：') +
        esc(t) +
        '">' +
        esc(t) +
        '</button>',
    )
    .join('');
}
function card(item: Item) {
  const primary = item.categories[0] ?? 'news';
  const itemTimestamp = isResource(item) ? item.updatedAt || item.publishedAt : item.publishedAt;
  const dateLabel = isResource(item)
    ? ui('仓库 / 页面更新 ')
    : item.tags.includes('社区讨论')
      ? ui('讨论发布 ')
      : ui('发布 ');
  return (
    '<article class="news-card" data-item-id="' +
    esc(item.id) +
    '"><div class="card-top"><div class="card-context"><span class="category-badge badge-' +
    primary +
    '">' +
    icon(categoryIcons[primary]) +
    ui(labels[primary]) +
    '</span><span class="meta-separator" aria-hidden="true"></span><span class="source-meta"><span>' +
    esc(item.sourceName) +
    '</span><span aria-hidden="true">·</span><time datetime="' +
    esc(itemTimestamp) +
    '" title="' +
    esc(stamp(itemTimestamp)) +
    '">' +
    dateLabel +
    dateText(itemTimestamp) +
    '</time></span></div>' +
    saveButton(item) +
    '</div><a class="card-title" href="' +
    esc(item.url) +
    '" target="_blank" rel="noopener noreferrer"><h3>' +
    esc(item.title) +
    '</h3>' +
    icon('arrow') +
    '</a><p class="card-summary">' +
    esc(item.summary) +
    '</p>' +
    '<div class="card-tags">' +
    tagButtons(item) +
    '</div>' +
    (item.metricValue !== null
      ? '<div class="metric-line">' +
        icon(item.metricLabel === 'stars' ? 'star' : 'bolt') +
        esc(metric(item)) +
        (growthDelta(item) > 0
          ? '<span class="metric-delta">+' + compact.format(growthDelta(item)) + '</span>'
          : '') +
        '<span>' +
        (item.metricLabel === 'stars'
          ? ui('累计关注')
          : item.metricLabel === 'downloads'
            ? ui('下载统计')
            : item.metricLabel === 'points'
              ? ui('社区积分')
              : ui('点赞统计')) +
        '</span></div>'
      : '') +
    '</article>'
  );
}
function renderPaper(featuredId?: string) {
  if (!feed) return;
  get('#paper-stamp').textContent = feed.generatedAt
    ? ui('快照 ') + stampTime.format(new Date(feed.generatedAt))
    : '';
  // textContent keeps AI-written copy inert; static snapshots simply stay hidden
  const note = get('#editor-note');
  note.textContent = feed.editorNote?.text || '';
  note.hidden = !feed.editorNote?.text;
  const picks = (selectEdition(feed.items).news as Item[]).filter((i) => i.id !== featuredId);
  const lead = picks[0];
  const rest = picks.slice(1, 6);
  get('#paper-list').innerHTML = lead
    ? '<li class="paper-lead"><a href="' +
      esc(lead.url) +
      ui(
        '" target="_blank" rel="noopener noreferrer"><span class="paper-flag">头条</span><strong>',
      ) +
      esc(lead.title) +
      '</strong><span class="paper-meta">' +
      dateText(lead.publishedAt) +
      '</span></a></li>' +
      rest
        .map(
          (i) =>
            '<li><a class="paper-item" href="' +
            esc(i.url) +
            '" target="_blank" rel="noopener noreferrer"><span class="paper-item-title">' +
            esc(i.title) +
            '</span></a></li>',
        )
        .join('')
    : ui('<li class="paper-empty">近 7 天暂无更多可核实日期的动态，不用旧内容凑数。</li>');
  const edition = selectEdition(feed.items);
  get('#paper-foot').textContent =
    ui('本期精选 ') + (edition.news.length + edition.tools.length) + ui(' 条 · 动态与工具分开读');
}
function renderHighlights() {
  if (!feed) return;
  const edition = selectEdition(feed.items);
  const featured = edition.news[0] as Item | undefined;
  const feature = get('#featured');
  feature.classList.remove('skeleton');
  feature.setAttribute('aria-busy', 'false');
  if (featured) {
    feature.innerHTML =
      ui(
        '<div class="feature-top"><span class="feature-eyebrow"><span class="live-dot"></span> 近 7 天 · 动态精选</span>',
      ) +
      saveButton(featured) +
      '</div><a class="feature-title" href="' +
      esc(featured.url) +
      '" target="_blank" rel="noopener noreferrer"><h2>' +
      esc(featured.title) +
      '</h2></a><p>' +
      esc(featured.summary) +
      '</p>' +
      '<div class="card-tags">' +
      tagButtons(featured) +
      '</div><div class="feature-bottom"><span>' +
      esc(featured.sourceName) +
      ' · ' +
      dateText(featured.publishedAt) +
      '</span><a href="' +
      esc(featured.url) +
      ui(
        '" target="_blank" rel="noopener noreferrer" class="feature-read" aria-label="阅读原文：',
      ) +
      esc(featured.title) +
      ui('">阅读原文 ') +
      icon('arrow') +
      '</a></div>';
  } else {
    feature.innerHTML =
      ui(
        '<span class="feature-eyebrow">近 7 天 · 动态精选</span><h2>暂无近期动态</h2><p>近 7 天没有可核实发布日期的动态。历史内容仍可在下方浏览。</p><a class="feature-read" href="#discover">浏览全部资讯 ',
      ) +
      icon('arrow') +
      '</a>';
  }
  const trending = edition.tools as Item[];
  get('#trending').innerHTML = trending.length
    ? trending
        .map(
          (item) =>
            '<a class="trending-item" href="' +
            esc(item.url) +
            '" target="_blank" rel="noopener noreferrer"><span class="trending-info"><strong>' +
            esc(item.title.split('/').pop() || item.title) +
            '</strong><span>' +
            esc(item.summary) +
            '</span><span>' +
            esc(item.sourceName) +
            ' · ' +
            ui('页面创建 ') +
            dateText(item.publishedAt) +
            '</span></span></a>',
        )
        .join('')
    : ui('<p class="empty-trending">近 30 天暂无新建工具，完整项目库仍可浏览。</p>');
  renderPaper(featured?.id);
}
function renderResults() {
  get('#follow-active-tag').hidden = !tag;
  renderTabs();
  syncSaved();
  get('#china-filter').setAttribute('aria-pressed', String(chinaOnly));
  get('#active-tag').hidden = !tag;
  get('#active-tag').textContent = tag ? ui('标签：') + tag + ' ×' : '';
  get('#clear-filters').hidden = !(
    tag ||
    chinaOnly ||
    query ||
    category !== 'all' ||
    days ||
    savedOnly
  );
  get('#sort-note').hidden = !SORT_NOTES[sort];
  get('#sort-note').textContent = ui(SORT_NOTES[sort] || '');
  if (!feed) return;
  const filtered = filterItems(feed.items, {
    query,
    tag,
    chinaOnly,
    category,
    days,
    sort,
    savedOnly,
    saved,
  }) as Item[];
  get('#discover-title').textContent = savedOnly ? ui('我的收藏') : ui('全部资讯');
  get('#result-count').textContent =
    (savedOnly ? ui('收藏，') : '') +
    filtered.length +
    ui(' 条结果') +
    (query ? ui('，搜索「') + query + (currentLanguage() === 'en' ? '”' : '」') : '') +
    (chinaOnly ? ui('，中国 AI 相关') : '') +
    (tag ? (currentLanguage() === 'en' ? ' / ' : '，') + tag : '');
  get('#search-feedback').textContent = get('#result-count').textContent;
  const grid = get('#feed-grid');
  grid.setAttribute('aria-busy', 'false');
  grid.innerHTML = filtered.length
    ? filtered.slice(0, limit).map(card).join('')
    : '<div class="empty-state">' +
      icon(savedOnly ? 'bookmark' : 'search') +
      '<h3>' +
      (savedOnly ? ui('还没有符合条件的收藏') : ui('没有匹配的资讯')) +
      '</h3><p>' +
      (savedOnly ? ui('点击文章旁的书签即可收藏。') : ui('试试其他关键词或分类。')) +
      ui(
        '</p><button class="secondary-button" data-action="reset">清除筛选，查看全部</button></div>',
      );
  get('#load-more').hidden = filtered.length <= limit;
  get('#end-note').hidden = filtered.length === 0 || filtered.length > limit;
}
function renderHealth() {
  if (!feed) return;
  const stale = Date.now() - Date.parse(feed.generatedAt) > 36 * 3600000;
  get('#edition-status').textContent = stale ? ui('内容等待更新') : ui('今日内容已更新');
  const notice = get('#health-notice');
  notice.hidden = !stale;
  notice.innerHTML =
    icon('info') + '<span>' + ui('内容已超过 36 小时未更新，请留意发布时间。') + '</span>';
  get('#updated-at').textContent = ui('快照生成于 ') + stamp(feed.generatedAt);
  get('#source-list').innerHTML = feed.sources
    .map(
      (source) =>
        '<div class="source-row"><div class="source-detail"><a href="' +
        esc(source.homepage) +
        '" target="_blank" rel="noopener noreferrer">' +
        esc(source.name) +
        '</a><span>' +
        ui('最近成功同步：') +
        stamp(source.lastSuccessAt) +
        '</span>' +
        (source.error ? '<span class="source-error">' + esc(source.error) + '</span>' : '') +
        '</div><span class="source-status ' +
        (source.status === 'ok' ? 'success' : 'error') +
        '">' +
        (source.status === 'ok' ? ui('同步正常') : ui('暂未同步')) +
        '</span></div>',
    )
    .join('');
}

interface SnapshotStats {
  items?: number;
  dailyItems?: number;
  retainedItems?: number;
}
interface ArchiveDay {
  date: string;
  generatedAt: string;
  stats: SnapshotStats;
}
interface ArchiveEdition {
  selectionVersion?: number;
  trending?: { title: string; url: string; sourceName: string }[];
  stats?: SnapshotStats;
  lead?: { title: string; url: string; sourceName: string }[];
}
interface StatsPayload {
  days: { date: string; items: number }[];
  categories: { category: string; n: number }[];
  tags: { tag: string; n: number }[];
  sources: { status: string }[];
}
const archiveCount = (stats?: SnapshotStats) =>
  stats?.dailyItems === undefined
    ? ui('旧版仅记录库存 ') + (stats?.items ?? 0)
    : stats.dailyItems +
      ui(' 条信号（近 24 小时）') +
      (stats.retainedItems === undefined ? '' : ui(' · 当前保留 ') + stats.retainedItems);
let archiveDays: ArchiveDay[] | null = null;
let archiveDate: string | undefined;
async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { cache: 'no-cache', signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error('HTTP ' + response.status);
  return (await response.json()) as T;
}
function loadArchive(date?: string) {
  archiveDate = date;
  const box = get('#archive-list');
  const attempt = date
    ? fetchJson<ArchiveEdition>('/api/archive?date=' + encodeURIComponent(date)).then((edition) => {
        const lead = edition.lead || [];
        const tools = edition.selectionVersion === 1 ? edition.trending || [] : [];
        box.innerHTML =
          ui('<button class="text-link" data-action="archive">返回往期列表</button>') +
          '<p class="archive-date">' +
          esc(date) +
          ' · ' +
          archiveCount(edition.stats) +
          '</p>' +
          (lead.length
            ? '<ol class="archive-lead">' +
              lead
                .map(
                  (l) =>
                    '<li><a href="' +
                    esc(l.url) +
                    '" target="_blank" rel="noopener noreferrer">' +
                    esc(l.title) +
                    '</a></li>',
                )
                .join('') +
              '</ol>'
            : ui('<p class="dialog-empty">这一期没有留下要目。</p>')) +
          (tools.length
            ? ui('<h3>近期工具发现</h3>') +
              '<ol class="archive-lead">' +
              tools
                .map(
                  (item) =>
                    '<li><a href="' +
                    esc(item.url) +
                    '" target="_blank" rel="noopener noreferrer">' +
                    esc(item.title) +
                    '</a></li>',
                )
                .join('') +
              '</ol>'
            : '');
      })
    : (archiveDays
        ? Promise.resolve(archiveDays)
        : fetchJson<{ days: ArchiveDay[] }>('/api/archive').then((data) => {
            archiveDays = data.days || [];
            return archiveDays;
          })
      ).then((days) => {
        box.innerHTML = days.length
          ? '<ol class="archive-days">' +
            days
              .map(
                (d) =>
                  '<li><button class="archive-day" data-action="archive-day" data-date="' +
                  esc(d.date) +
                  '"><strong>' +
                  esc(d.date) +
                  '</strong><span>' +
                  archiveCount(d.stats) +
                  ui(' · 付印 ') +
                  stampTime.format(new Date(d.generatedAt)) +
                  '</span></button></li>',
              )
              .join('') +
            '</ol>'
          : ui('<p class="dialog-empty">第一期还没付印；明早 09:05 后再来。</p>');
      });
  return attempt.catch(() => {
    box.textContent = ui('往期读取失败，稍后再试。');
  });
}
function loadStats() {
  const box = get('#stats-list');
  if (box.dataset.loaded) return Promise.resolve();
  box.textContent = ui('正在合算…');
  const bars = (rows: { label: string; n: number }[], max: number) =>
    '<ol class="stat-bars">' +
    rows
      .map(
        (r) =>
          '<li><span class="stat-label">' +
          esc(r.label) +
          '</span><span class="stat-bar"><i style="width:' +
          Math.round((r.n / max) * 100) +
          '%"></i></span><span class="stat-value">' +
          r.n +
          '</span></li>',
      )
      .join('') +
    '</ol>';
  return fetchJson<StatsPayload>('/api/stats')
    .then((data) => {
      box.dataset.loaded = '1';
      const dayMax = Math.max(1, ...data.days.map((d) => d.items));
      const catMax = Math.max(1, ...data.categories.map((c) => c.n));
      box.innerHTML =
        ui('<h3>每日信号（近 24 小时）</h3>') +
        (data.days.length
          ? bars(
              data.days.map((d) => ({ label: d.date.slice(5), n: d.items })),
              dayMax,
            )
          : ui('<p class="dialog-empty">出刊记录将从第一轮完整采集后开始累积。</p>')) +
        ui('<h3>分类分布</h3>') +
        (data.categories.length
          ? bars(
              data.categories.map((c) => ({
                label: ui(labels[c.category as Category] || c.category),
                n: c.n,
              })),
              catMax,
            )
          : ui('<p class="dialog-empty">暂无分类数据。</p>')) +
        ui('<h3>高频标签</h3>') +
        (data.tags.length
          ? '<p class="stat-tags">' +
            data.tags.map((t) => esc(t.tag) + ' <span>' + t.n + '</span>').join(' · ') +
            '</p>'
          : ui('<p class="dialog-empty">暂无标签数据。</p>'));
    })
    .catch(() => {
      box.textContent = ui('统计读取失败，稍后再试。');
    });
}
let loadFailed = false;
function renderLoadError() {
  get('#feed-grid').setAttribute('aria-busy', 'false');
  get('#feed-grid').innerHTML =
    '<div class="empty-state">' +
    icon('globe') +
    ui(
      '<h3>信号暂时没有抵达</h3><p>网站数据加载失败，请检查网络后重试。</p><button class="secondary-button" data-action="reload">重新加载</button></div>',
    );
  get('#result-count').textContent = ui('暂时无法读取数据');
  get('#edition-status').textContent = ui('数据加载失败');
  get('#featured').classList.remove('skeleton');
  get('#featured').setAttribute('aria-busy', 'false');
  get('#featured').innerHTML = ui('<h2>稍等，好内容正在路上。</h2><p>请重新加载网站快照。</p>');
  get('#trending').innerHTML = ui('<p class="empty-trending">等待数据加载。</p>');
  get('#paper-list').innerHTML = ui('<li class="paper-empty">要目暂未送达，请重新加载。</li>');
  get('#paper-foot').textContent = '';
  get('#updated-at').textContent = ui('尚未读取到可用快照');
}
async function load() {
  if (loading) return;
  loading = true;
  const reload = document.querySelector<HTMLButtonElement>('[data-action="reload"]');
  if (reload) reload.disabled = true;
  try {
    const response = await fetch(
      import.meta.env.VITE_FEED_URL || import.meta.env.BASE_URL + 'data/feed.json',
      {
        cache: 'no-cache',
        signal: AbortSignal.timeout(15000),
      },
    );
    if (!response.ok) throw new Error('HTTP ' + response.status);
    feed = validateFeed(await response.json());
    loadFailed = false;
    if (cloud) {
      // 往期/统计依赖云端 API，静态快照模式保持隐藏
      get('#nav-archive').hidden = false;
      get('#nav-stats').hidden = false;
    }
    renderHealth();
    renderHighlights();
    renderResults();
  } catch (error) {
    if (feed) {
      toast(ui('重新加载失败，保留当前快照。'));
    } else {
      loadFailed = true;
      renderLoadError();
    }
    console.error('Feed load failed', error);
  } finally {
    loading = false;
    if (reload) reload.disabled = false;
  }
}
function reset() {
  clearTimeout(searchTimer);
  category = 'all';
  query = '';
  tag = '';
  chinaOnly = false;
  days = 0;
  sort = 'latest';
  savedOnly = false;
  limit = 12;
  get<HTMLInputElement>('#search').value = '';
  get<HTMLInputElement>('#search-modal-input').value = '';
  get<HTMLSelectElement>('#time-filter').value = '0';
  get<HTMLSelectElement>('#sort').value = 'latest';
  renderResults();
}
function scrollToDiscover() {
  get('#discover').scrollIntoView({
    behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
  });
}
document.addEventListener('click', (event) => {
  const target =
    event.target instanceof Element
      ? event.target.closest<HTMLButtonElement>('button[data-action]')
      : null;
  if (!target) return;
  switch (target.dataset.action) {
    case 'language':
      if (!toggleLanguage()) toast(ui('语言已切换；当前浏览器无法保存偏好。'));
      break;
    case 'follow-tag':
      account.follow(tag);
      break;
    case 'china':
      chinaOnly = !chinaOnly;
      limit = 12;
      renderResults();
      break;
    case 'tag':
      tag = target.dataset.tag || '';
      limit = 12;
      renderResults();
      get('#active-tag').focus({ preventScroll: true });
      scrollToDiscover();
      break;
    case 'clear-tag':
      tag = '';
      limit = 12;
      renderResults();
      get('#china-filter').focus({ preventScroll: true });
      break;
    case 'sources':
      get<HTMLDialogElement>('#sources-dialog').showModal();
      break;
    case 'archive':
      archiveDays = null; // every open re-reads, so today's edition shows up
      get<HTMLDialogElement>('#archive-dialog').showModal();
      void loadArchive();
      break;
    case 'archive-day':
      void loadArchive(target.dataset.date);
      break;
    case 'stats':
      get<HTMLDialogElement>('#stats-dialog').showModal();
      void loadStats();
      break;
    case 'close-dialog':
      target.closest('dialog')?.close();
      break;
    case 'reload':
      void load();
      break;
    case 'category': {
      const next = target.dataset.category;
      if (next === 'all' || (next && Object.hasOwn(labels, next))) {
        category = next as Category | 'all';
        limit = 12;
        renderResults();
        get<HTMLButtonElement>('[data-category="' + category + '"]').focus({ preventScroll: true });
      }
      break;
    }
    case 'saved':
      if (account.requireAuth(ui('登录后才能查看收藏。'))) break;
      savedOnly = !savedOnly;
      limit = 12;
      renderResults();
      scrollToDiscover();
      break;
    case 'projects':
      reset();
      category = 'projects';
      sort = 'hot';
      get<HTMLSelectElement>('#sort').value = 'hot';
      renderResults();
      scrollToDiscover();
      break;
    case 'save': {
      const id = target.dataset.id;
      if (!id) break;
      if (account.save(id)) break;
      const saveScope = target.closest('#featured') ? '#featured' : '#feed-grid';
      if (saved.has(id)) saved.delete(id);
      else saved.add(id);
      const persisted = writeStorage('signal-saved', JSON.stringify([...saved]));
      if (savedOnly) {
        renderHighlights();
        renderResults();
        document
          .querySelector<HTMLButtonElement>(
            saveScope + ' [data-action="save"][data-id="' + CSS.escape(id) + '"]',
          )
          ?.focus({ preventScroll: true });
      } else {
        syncSaved();
        syncSaveButtons(id);
      }
      toast(
        persisted
          ? saved.has(id)
            ? ui('已收藏，留给有空的自己。')
            : ui('已取消收藏。')
          : ui('已更新；当前浏览器无法持久保存收藏。'),
      );
      break;
    }
    case 'more': {
      const oldLimit = limit;
      limit += 12;
      renderResults();
      document
        .querySelector<HTMLAnchorElement>(
          '.news-card:nth-child(' + (oldLimit + 1) + ') .card-title',
        )
        ?.focus({ preventScroll: true });
      break;
    }
    case 'open-search':
      openSearch();
      break;
    case 'reset':
      reset();
      break;
  }
});
function openSearch() {
  const dialog = get<HTMLDialogElement>('#search-dialog');
  if (document.querySelector('dialog[open]') && !dialog.open) return;
  const input = get<HTMLInputElement>('#search-modal-input');
  input.value = query;
  if (!dialog.open) dialog.showModal();
  input.focus({ preventScroll: true });
  input.select();
}
for (const selector of ['#search', '#search-modal-input']) {
  get<HTMLInputElement>(selector).addEventListener('input', (event) => {
    query = (event.target as HTMLInputElement).value;
    get<HTMLInputElement>('#search').value = query;
    get<HTMLInputElement>('#search-modal-input').value = query;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      limit = 12;
      renderResults();
    }, 120);
  });
}
get<HTMLFormElement>('#search-form').addEventListener('submit', (event) => {
  event.preventDefault();
  clearTimeout(searchTimer);
  limit = 12;
  renderResults();
  get<HTMLDialogElement>('#search-dialog').close();
  scrollToDiscover();
  get<HTMLInputElement>('#search').focus({ preventScroll: true });
});
get<HTMLSelectElement>('#time-filter').addEventListener('change', (event) => {
  days = Number((event.target as HTMLSelectElement).value);
  limit = 12;
  renderResults();
});
get<HTMLSelectElement>('#sort').addEventListener('change', (event) => {
  sort = (event.target as HTMLSelectElement).value;
  limit = 12;
  renderResults();
});
document.addEventListener('keydown', (event) => {
  if (event.isComposing || event.defaultPrevented) return;
  if (event.key === 'Escape' && get<HTMLDialogElement>('#search-dialog').open) {
    event.preventDefault();
    get<HTMLDialogElement>('#search-dialog').close();
    return;
  }
  if (
    event.key.toLowerCase() === 'f' &&
    (event.ctrlKey || event.metaKey) &&
    !event.altKey &&
    !event.shiftKey &&
    (!document.querySelector('dialog[open]') || get<HTMLDialogElement>('#search-dialog').open)
  ) {
    event.preventDefault();
    openSearch();
    return;
  }
  if (
    event.key === '/' &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    !document.querySelector('dialog[open]') &&
    !(event.target instanceof HTMLInputElement) &&
    !(event.target instanceof HTMLTextAreaElement) &&
    !(event.target instanceof HTMLSelectElement) &&
    !(event.target instanceof HTMLElement && event.target.isContentEditable)
  ) {
    event.preventDefault();
    get<HTMLInputElement>('#search').focus();
  }
});
document.querySelectorAll('dialog').forEach((dialog) => {
  dialog.addEventListener('click', (event) => {
    if (event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    if (
      event.clientX < rect.left ||
      event.clientX > rect.right ||
      event.clientY < rect.top ||
      event.clientY > rect.bottom
    )
      dialog.close();
  });
});
renderTabs();
syncSaved();
initMotion();
const account = initAccount({
  saved(ids) {
    saved = ids === null ? readSaved() : new Set(ids);
    renderHighlights();
    renderResults();
    syncSaved();
  },
  tag(value) {
    tag = value;
    limit = 12;
    renderResults();
    scrollToDiscover();
  },
  toast,
});
document.addEventListener('signal:language', () => {
  dateFormat = new Intl.DateTimeFormat(locale(), {
    timeZone: 'Asia/Shanghai',
    month: '2-digit',
    day: '2-digit',
  });
  fullDate = new Intl.DateTimeFormat(locale(), {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  stampTime = new Intl.DateTimeFormat(locale(), {
    timeZone: 'Asia/Shanghai',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  renderEditionDate();
  theme.sync();
  renderResults();
  if (feed) {
    renderHealth();
    renderHighlights();
  } else if (loadFailed) renderLoadError();
  get('#toast').classList.remove('visible');
  delete get('#stats-list').dataset.loaded;
  if (get<HTMLDialogElement>('#stats-dialog').open) void loadStats();
  if (get<HTMLDialogElement>('#archive-dialog').open) void loadArchive(archiveDate);
});
void load();
