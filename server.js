'use strict';

const express = require('express');
const path = require('path');
const { SPECIAL_ARTICLES, DAILY_QUIZZES } = require('./data/live-curriculum');

const app = express();
const port = Number(process.env.PORT || 8080);
const host = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';

const FAVICON_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#214E3A"/><text x="50%" y="54%" dominant-baseline="middle" text-anchor="middle" font-size="34" font-weight="700" fill="#FFFFFF" font-family="sans-serif">史</text></svg>';

const USER_AGENT = 'Mozilla/5.0';
const FETCH_TIMEOUT_MS = 6000;

const MARKET_CACHE_TTL_MS = 15 * 60 * 1000;
const MARKET_MIN_REFRESH_MS = 45 * 1000;
const NEWS_CACHE_TTL_MS = 20 * 60 * 1000;
const NEWS_MIN_REFRESH_MS = 60 * 1000;

const YAHOO_SYMBOLS = [
  { symbol: '^GSPC', name: '标普 500', category: '股市宽基', unit: '', decimals: 2, lessonId: 9 },
  { symbol: '^NDX', name: '纳斯达克 100', category: '科技宽基', unit: '', decimals: 2, lessonId: 9 },
  { symbol: '000300.SS', name: '沪深 300', category: 'A股宽基', unit: '', decimals: 2, lessonId: 9 },
  { symbol: 'GC=F', name: '现货/期货黄金', category: '避险资产', unit: '美元/盎司', decimals: 2, lessonId: 2 },
  { symbol: '^TNX', name: '10年期美债收益率', category: '利率之锚', unit: '%', decimals: 3, lessonId: 15 },
  { symbol: 'BTC-USD', name: '比特币', category: '高波动数字资产', unit: '美元', decimals: 2, lessonId: 14 }
];

const NEWS_RSS_URL = 'https://news.google.com/rss/headlines/section/topic/BUSINESS?hl=zh-CN&gl=CN&ceid=CN:zh-Hans';
const FRANKFURTER_URL = 'https://api.frankfurter.app/latest?from=USD&to=CNY,EUR,JPY';

const HYPE_REGEX = /暴跌|崩盘|狂飙|暴涨|突发|血洗|史诗|惊天|翻倍|爆雷|惨跌|新高|恐慌/g;

const NEWS_TOPIC_RULES = [
  { re: /美联储|降息|加息|利率|央行|贴息|货币政策|LPR|MLF/, lessonId: 15, topicTag: '利率与央行' },
  { re: /通胀|CPI|PPI|物价|涨价|促内需|消费贷/, lessonId: 7, topicTag: '通胀与消费' },
  { re: /黄金|贵金属|白银|金价/, lessonId: 2, topicTag: '黄金与避险' },
  { re: /国债|债市|债券|收益率|债基/, lessonId: 17, topicTag: '债券与固收' },
  { re: /芯片|AI|人工智能|英伟达|半导体|科技|算力|互联网/, lessonId: 9, topicTag: '科技与宽基' },
  { re: /房|楼市|地产|房贷|按揭|租房/, lessonId: 25, topicTag: '房产决策' },
  { re: /汇率|美元|人民币|日元|外汇|欧元/, lessonId: 16, topicTag: '汇率常识' },
  { re: /比特币|加密|币圈|虚拟货币|稳定币|以太坊/, lessonId: 14, topicTag: '数字资产防坑' },
  { re: /关税|石油|原油|航运|海峡|运河|贸易|出口|地缘/, lessonId: 31, topicTag: '全球商贸与周期' },
  { re: /分红|股息|红利/, lessonId: 28, topicTag: '红利与收息' },
  { re: /银行|存款|理财|保险/, lessonId: 17, topicTag: '银行与理财' },
  { re: /恒生|港股|A股|沪深|标普|纳斯达克|大盘|指数|IPO|新股|股票|财报/, lessonId: 9, topicTag: '股市与宽基' }
];

const marketCache = {
  data: null,
  fetchedAtMs: 0,
  inFlight: null
};

const newsCache = {
  data: null,
  fetchedAtMs: 0,
  inFlight: null
};

function roundNum(val, decimals = 2) {
  if (!Number.isFinite(val)) return null;
  const factor = 10 ** decimals;
  return Math.round(val * factor) / factor;
}

async function fetchWithTimeout(url, options = {}, timeoutMs = FETCH_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      ...options,
      headers: {
        'User-Agent': USER_AGENT,
        ...(options.headers || {})
      },
      signal: controller.signal
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} for ${url}`);
    }
    return res;
  } finally {
    clearTimeout(timer);
  }
}

function buildCoachNote(item) {
  const { symbol, price, changePct, position52wPct, drawdownFromHighPct } = item;
  const absDd = Math.abs(drawdownFromHighPct || 0);
  const moveStr = Number.isFinite(changePct)
    ? `${changePct >= 0 ? '涨' : '跌'} ${Math.abs(changePct).toFixed(2)}%`
    : '小幅波动';

  if (symbol === '^GSPC') {
    if (absDd >= 10) {
      return `标普 500 距 52 周高点已回撤 ${absDd.toFixed(1)}%（日内${moveStr}），正处于历史常见回调区间；宽基定投此时更应守住纪律，别被恐慌吓出局。`;
    }
    if (position52wPct >= 80) {
      return `标普 500 位于 52 周区间的 ${position52wPct}% 高位（距高点仅回撤 ${absDd.toFixed(1)}%），稳健定投胜过追高梭哈，国内买 QDII 务必先查溢价率。`;
    }
    return `标普 500 位于 52 周区间 ${position52wPct}% 位置（日内${moveStr}），行业分散且具新陈代谢机制，适合作为全球权益组合的核心底仓。`;
  }

  if (symbol === '^NDX') {
    if (absDd >= 12) {
      return `纳斯达克 100 距 52 周高点回撤 ${absDd.toFixed(1)}%（日内${moveStr}），科技权重高、对利率敏感，波动大于大盘，切忌借钱加杠杆扛回撤。`;
    }
    if (position52wPct >= 80) {
      return `纳斯达克 100 处在 52 周高位区（${position52wPct}% 分位），成长弹性强但估值敏感度高，建议控制科技敞口比例并警惕高溢价追涨。`;
    }
    return `纳斯达克 100 位于 52 周区间 ${position52wPct}% 位置（距高点回撤 ${absDd.toFixed(1)}%），长期靠头部科技盈利驱动，配置时需匹配能承受 30%+ 波动的耐心。`;
  }

  if (symbol === '000300.SS') {
    if (absDd >= 10) {
      return `沪深 300 距高点回撤 ${absDd.toFixed(1)}%（日内${moveStr}），A 股蓝筹周期钟摆明显，估值消化期更适合用分批定投收集便宜筹码。`;
    }
    return `沪深 300 当前报 ${price.toFixed(2)} 点（日内${moveStr}），囊括 A 股核心龙头企业，结合 PE/PB 温度计分批布局、高估适度再平衡体验更稳。`;
  }

  if (symbol === 'GC=F') {
    if (absDd >= 15) {
      return `黄金距 52 周高点已回撤 ${absDd.toFixed(1)}%（报 ${price.toFixed(1)} 美元/盎司），提醒我们避险资产同样会大幅波动，适合做 5%～15% 压舱而非满仓博弈。`;
    }
    if (position52wPct >= 80) {
      return `黄金处于 52 周高位区（${position52wPct}% 分位，报 ${price.toFixed(1)} 美元/盎司），黄金本身不生息，追高性价比下降，更适合按配置比例逢低分散持有。`;
    }
    return `黄金现报 ${price.toFixed(1)} 美元/盎司（日内${moveStr}），与股票相关性较低，是对冲信用风险与通胀意外的经典资产配置“减震器”。`;
  }

  if (symbol === '^TNX') {
    if (price >= 4.5) {
      return `10 年期美债收益率达 ${price.toFixed(2)}%（处于偏紧区间），全球资产“估值地心引力”较强，长债价格承压、高估值成长股更考验真实盈利。`;
    }
    if (price >= 3.5) {
      return `10 年期美债收益率为 ${price.toFixed(2)}%（位于 52 周 ${position52wPct}% 分位），处于中性偏高利率带，兼顾票息吸引力与股债再平衡空间。`;
    }
    return `10 年期美债收益率处于 ${price.toFixed(2)}% 偏宽松区间，融资成本较低，对长久期债券和成长型权益估值相对友好。`;
  }

  if (symbol === 'BTC-USD') {
    if (absDd >= 25) {
      return `比特币距 52 周高点已大幅回撤 ${absDd.toFixed(1)}%（报 ${Math.round(price).toLocaleString('en-US')} 美元），再次印证其超高波动属性，绝不可用生活费或加杠杆参与。`;
    }
    return `比特币现报 ${Math.round(price).toLocaleString('en-US')} 美元（日内${moveStr}），无现金流估值锚且波动剧烈，若关注务必严守极小仓位边界并远离高息理财与合约。`;
  }

  if (symbol === 'USD/CNY') {
    if (price <= 6.8) {
      return `美元/人民币报 ${price.toFixed(4)}，人民币相对走强会温和折减未锁汇美元资产换算回人民币的账面收益，配置海外 ETF 需同时关注汇率维度。`;
    }
    if (price >= 7.2) {
      return `美元/人民币报 ${price.toFixed(4)}（处于偏高区间），换汇成本上升且可能推高国内 QDII 抢筹情绪，切忌在汇率和溢价双高时盲目追买海外基金。`;
    }
    return `美元/人民币现报 ${price.toFixed(4)}，投资海外资产的真实收益 = 标的涨跌 + 汇率波动，跨币种分散有助于平滑单一货币购买力风险。`;
  }

  if (symbol === 'USD/JPY') {
    if (price >= 150) {
      return `美元/日元报 ${price.toFixed(2)}，日元处于历史偏弱区间；历史上“低息借日元套利”在汇率逆转时易触发全球连锁去杠杆，切忌盲目外币负债。`;
    }
    return `美元/日元报 ${price.toFixed(2)}，日元汇率受美日利差驱动明显，是观察全球套息交易与亚洲资金流向的重要风向标。`;
  }

  return `当前报价 ${price}，请关注资产长期现金流与仓位纪律，避免被短期涨跌牵着情绪走。`;
}

function buildMacroSummary(indicators) {
  const bySym = Object.fromEntries(indicators.map((it) => [it.symbol, it]));
  const tnx = bySym['^TNX'];
  const spx = bySym['^GSPC'];
  const csi = bySym['000300.SS'];
  const gold = bySym['GC=F'];

  const parts1 = [];
  if (tnx) {
    const rateDesc = tnx.price >= 4.5 ? '偏高利率区间，对全球估值形成“地心引力”约束' : tnx.price >= 3.5 ? '中性偏紧利率区间' : '相对宽松利率区间';
    parts1.push(`10 年期美债收益率最新报 ${tnx.price.toFixed(2)}%（${rateDesc}）`);
  }
  if (gold) {
    const goldDd = Math.abs(gold.drawdownFromHighPct || 0);
    parts1.push(
      goldDd >= 10
        ? `黄金报 ${gold.price.toFixed(0)} 美元/盎司（距 52 周高点回撤 ${goldDd.toFixed(1)}%）`
        : `黄金报 ${gold.price.toFixed(0)} 美元/盎司（位于 52 周 ${gold.position52wPct}% 分位）`
    );
  }

  const parts2 = [];
  if (spx) {
    const spxMove = spx.changePct >= 0 ? `+${spx.changePct.toFixed(2)}%` : `${spx.changePct.toFixed(2)}%`;
    parts2.push(`标普 500 报 ${spx.price.toFixed(1)} 点（${spxMove}，距高点回撤 ${Math.abs(spx.drawdownFromHighPct).toFixed(1)}%）`);
  }
  if (csi) {
    const csiMove = csi.changePct >= 0 ? `+${csi.changePct.toFixed(2)}%` : `${csi.changePct.toFixed(2)}%`;
    parts2.push(`沪深 300 报 ${csi.price.toFixed(1)} 点（${csiMove}）`);
  }

  const sentence1 = parts1.length > 0
    ? `利率与避险风向：${parts1.join('，')}。`
    : '全球宏观利率与避险资产实时脉搏已同步。';
  const sentence2 = parts2.length > 0
    ? `核心股市方面，${parts2.join('，')}——记住用多元宽基 + 债券压舱应对短期波动，比猜测明天涨跌更有效。`
    : '建议结合资产估值分位与家庭“四笔钱”期限纪律稳健配置，不追逐短期情绪噪音。';

  return `${sentence1}${sentence2}`;
}

async function fetchYahooSymbol(cfg) {
  const encoded = encodeURIComponent(cfg.symbol);
  let res;
  try {
    res = await fetchWithTimeout(`https://query1.finance.yahoo.com/v8/finance/chart/${encoded}?range=1y&interval=1d`);
  } catch {
    res = await fetchWithTimeout(`https://query2.finance.yahoo.com/v8/finance/chart/${encoded}?range=1y&interval=1d`);
  }
  const json = await res.json();
  const result = json?.chart?.result?.[0];
  if (!result || !result.meta) {
    throw new Error(`No chart result for ${cfg.symbol}`);
  }

  const meta = result.meta;
  const quote = result.indicators?.quote?.[0] || {};
  const validCloses = (quote.close || []).filter((v) => typeof v === 'number' && Number.isFinite(v) && v > 0);
  const validHighs = (quote.high || []).filter((v) => typeof v === 'number' && Number.isFinite(v) && v > 0);
  const validLows = (quote.low || []).filter((v) => typeof v === 'number' && Number.isFinite(v) && v > 0);

  const rawPrice =
    typeof meta.regularMarketPrice === 'number' && Number.isFinite(meta.regularMarketPrice)
      ? meta.regularMarketPrice
      : validCloses[validCloses.length - 1];

  if (!Number.isFinite(rawPrice) || rawPrice <= 0) {
    throw new Error(`Invalid price for ${cfg.symbol}`);
  }

  let rawChangePct =
    typeof meta.regularMarketChangePercent === 'number' && Number.isFinite(meta.regularMarketChangePercent)
      ? meta.regularMarketChangePercent
      : null;

  let rawPrevClose =
    typeof meta.previousClose === 'number' && Number.isFinite(meta.previousClose) && meta.previousClose > 0
      ? meta.previousClose
      : null;

  if (!rawPrevClose && validCloses.length >= 2) {
    const candidate = validCloses[validCloses.length - 2];
    const candPct = ((rawPrice - candidate) / candidate) * 100;
    if (rawChangePct === null || Math.abs(candPct - rawChangePct) < 0.35) {
      rawPrevClose = candidate;
    }
  }

  if (!rawPrevClose && rawChangePct !== null && rawChangePct > -99.9) {
    rawPrevClose = rawPrice / (1 + rawChangePct / 100);
  }

  if (!rawPrevClose && typeof meta.chartPreviousClose === 'number' && meta.chartPreviousClose > 0) {
    rawPrevClose = meta.chartPreviousClose;
  }

  if (rawChangePct === null && rawPrevClose && rawPrevClose > 0) {
    rawChangePct = ((rawPrice - rawPrevClose) / rawPrevClose) * 100;
  }

  const highCandidates = [rawPrice, ...validHighs, ...validCloses];
  if (typeof meta.fiftyTwoWeekHigh === 'number' && Number.isFinite(meta.fiftyTwoWeekHigh) && meta.fiftyTwoWeekHigh > 0) {
    highCandidates.push(meta.fiftyTwoWeekHigh);
  }
  const rawHigh52w = Math.max(...highCandidates);

  const lowCandidates = [rawPrice, ...validLows, ...validCloses];
  if (typeof meta.fiftyTwoWeekLow === 'number' && Number.isFinite(meta.fiftyTwoWeekLow) && meta.fiftyTwoWeekLow > 0) {
    lowCandidates.push(meta.fiftyTwoWeekLow);
  }
  const rawLow52w = Math.min(...lowCandidates);

  const range52w = rawHigh52w - rawLow52w;
  const position52wPct = range52w > 0
    ? Math.round(Math.max(0, Math.min(100, ((rawPrice - rawLow52w) / range52w) * 100)))
    : 50;

  const drawdownFromHighPct = rawHigh52w > 0
    ? roundNum(((rawPrice - rawHigh52w) / rawHigh52w) * 100, 2)
    : 0;

  const item = {
    symbol: cfg.symbol,
    name: cfg.name,
    category: cfg.category,
    unit: cfg.unit,
    lessonId: cfg.lessonId,
    price: roundNum(rawPrice, cfg.decimals),
    prevClose: roundNum(rawPrevClose, cfg.decimals),
    changePct: roundNum(rawChangePct ?? 0, 2),
    high52w: roundNum(rawHigh52w, cfg.decimals),
    low52w: roundNum(rawLow52w, cfg.decimals),
    position52wPct,
    drawdownFromHighPct,
    source: 'Yahoo Finance'
  };

  item.coachNote = buildCoachNote(item);
  return item;
}

async function fetchFrankfurterFx() {
  const res = await fetchWithTimeout(FRANKFURTER_URL);
  const json = await res.json();
  if (!json || !json.rates) {
    throw new Error('Invalid Frankfurter response');
  }
  const indicators = [];
  if (typeof json.rates.CNY === 'number' && Number.isFinite(json.rates.CNY)) {
    const item = {
      symbol: 'USD/CNY',
      name: '美元/人民币',
      category: '外汇汇率',
      unit: '',
      lessonId: 16,
      price: roundNum(json.rates.CNY, 4),
      prevClose: null,
      changePct: null,
      high52w: null,
      low52w: null,
      position52wPct: null,
      drawdownFromHighPct: null,
      source: 'Frankfurter ECB'
    };
    item.coachNote = buildCoachNote(item);
    indicators.push(item);
  }
  if (typeof json.rates.JPY === 'number' && Number.isFinite(json.rates.JPY)) {
    const item = {
      symbol: 'USD/JPY',
      name: '美元/日元',
      category: '外汇汇率',
      unit: '',
      lessonId: 16,
      price: roundNum(json.rates.JPY, 2),
      prevClose: null,
      changePct: null,
      high52w: null,
      low52w: null,
      position52wPct: null,
      drawdownFromHighPct: null,
      source: 'Frankfurter ECB'
    };
    item.coachNote = buildCoachNote(item);
    indicators.push(item);
  }
  return { fxDate: json.date || null, indicators };
}

async function loadMarketPulse(forceRefresh = false) {
  const now = Date.now();
  const age = now - marketCache.fetchedAtMs;

  if (marketCache.data) {
    const canBypass = forceRefresh && age > MARKET_MIN_REFRESH_MS;
    if (!canBypass && age < MARKET_CACHE_TTL_MS) {
      return { ...marketCache.data, cached: true };
    }
  }

  if (marketCache.inFlight) {
    return marketCache.inFlight;
  }

  marketCache.inFlight = (async () => {
    try {
      const yahooPromises = YAHOO_SYMBOLS.map((cfg) => fetchYahooSymbol(cfg));
      const fxPromise = fetchFrankfurterFx();
      const settled = await Promise.allSettled([...yahooPromises, fxPromise]);

      const indicators = [];
      for (let i = 0; i < YAHOO_SYMBOLS.length; i += 1) {
        const res = settled[i];
        if (res.status === 'fulfilled' && res.value) {
          indicators.push(res.value);
        }
      }

      let fxDate = null;
      const fxRes = settled[YAHOO_SYMBOLS.length];
      if (fxRes.status === 'fulfilled' && fxRes.value) {
        fxDate = fxRes.value.fxDate;
        indicators.push(...fxRes.value.indicators);
      }

      if (indicators.length === 0) {
        if (marketCache.data) {
          return { ...marketCache.data, cached: true, stale: true };
        }
        throw new Error('所有实时行情源暂时不可达');
      }

      const payload = {
        ok: true,
        fetchedAt: new Date().toISOString(),
        cached: false,
        indicators,
        fxDate,
        macroSummary: buildMacroSummary(indicators)
      };

      marketCache.data = payload;
      marketCache.fetchedAtMs = Date.now();
      return payload;
    } finally {
      marketCache.inFlight = null;
    }
  })();

  return marketCache.inFlight;
}

function decodeXmlEntities(str) {
  if (!str) return '';
  return str
    .replace(/^<!\[CDATA\[([\s\S]*?)\]\]>$/, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/\s+/g, ' ')
    .trim();
}

function extractXmlTag(block, tagName) {
  const re = new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`, 'i');
  const m = block.match(re);
  return m ? decodeXmlEntities(m[1]) : '';
}

function analyzeNewsItem(title) {
  const hypeMatches = [...new Set(title.match(HYPE_REGEX) || [])];
  const tone = hypeMatches.length > 0 ? 'hype' : 'calm';

  let relatedLessonId = 30;
  let topicTag = '新闻去噪';
  for (const rule of NEWS_TOPIC_RULES) {
    if (rule.re.test(title)) {
      relatedLessonId = rule.lessonId;
      topicTag = rule.topicTag;
      break;
    }
  }

  let denoiseTip;
  if (tone === 'hype') {
    denoiseTip = `标题含情绪放大词「${hypeMatches.slice(0, 3).join(' / ')}」：先剥离形容词，只看背后客观数据与政策事实，别被情绪标题诱导临时改仓位。`;
  } else if (relatedLessonId === 15) {
    denoiseTip = '货币与利率政策直接影响债市价格和股市估值锚，重点观察长期利率方向与节奏，而非单日市场波动。';
  } else if (relatedLessonId === 7) {
    denoiseTip = '物价、消费与通胀变化会传导至居民购买力和央行决策，建议对照家庭资产配置中的抗通胀比例思考。';
  } else if (relatedLessonId === 2) {
    denoiseTip = '贵金属受实际利率、避险情绪和央行购金共同驱动，适合放在多元配置的防震位置，忌追高满仓。';
  } else if (relatedLessonId === 16) {
    denoiseTip = '汇率变动会影响出口企业盈利与海外 QDII 基金的人民币折算收益，保持跨币种分散比押注单边汇率更稳。';
  } else if (relatedLessonId === 31) {
    denoiseTip = '关税、能源与航运变化往往通过供应链成本影响通胀与周期股盈利，警惕地缘消息带来的短期脉冲追涨。';
  } else {
    denoiseTip = '表态相对克制的信息仍需问自己一句：“它是否改变了企业未来 3～5 年的赚钱能力，或动摇了我的长期配置计划？”';
  }

  return {
    tone,
    hypeWords: hypeMatches,
    topicTag,
    relatedLessonId,
    denoiseTip
  };
}

function parseGoogleNewsRss(xml) {
  const items = [];
  const matches = xml.matchAll(/<item>([\s\S]*?)<\/item>/gi);
  for (const m of matches) {
    if (items.length >= 10) break;
    const block = m[1];
    const rawTitle = extractXmlTag(block, 'title');
    const link = extractXmlTag(block, 'link');
    const pubDate = extractXmlTag(block, 'pubDate');
    const source = extractXmlTag(block, 'source') || '财经快讯';

    if (!rawTitle || !link || !link.startsWith('https://')) {
      continue;
    }

    let title = rawTitle;
    const suffix = ` - ${source}`;
    if (source && title.endsWith(suffix)) {
      title = title.slice(0, -suffix.length).trim();
    }

    const analysis = analyzeNewsItem(title);
    items.push({
      title,
      source,
      pubDate,
      link,
      tone: analysis.tone,
      hypeWords: analysis.hypeWords,
      topicTag: analysis.topicTag,
      relatedLessonId: analysis.relatedLessonId,
      denoiseTip: analysis.denoiseTip
    });
  }
  return items;
}

async function loadLiveNews(forceRefresh = false) {
  const now = Date.now();
  const age = now - newsCache.fetchedAtMs;

  if (newsCache.data) {
    const canBypass = forceRefresh && age > NEWS_MIN_REFRESH_MS;
    if (!canBypass && age < NEWS_CACHE_TTL_MS) {
      return { ...newsCache.data, cached: true };
    }
  }

  if (newsCache.inFlight) {
    return newsCache.inFlight;
  }

  newsCache.inFlight = (async () => {
    try {
      const res = await fetchWithTimeout(NEWS_RSS_URL);
      const xml = await res.text();
      const items = parseGoogleNewsRss(xml);

      if (items.length === 0) {
        if (newsCache.data) {
          return { ...newsCache.data, cached: true, stale: true };
        }
        throw new Error('未能解析到有效的财经新闻条目');
      }

      const payload = {
        ok: true,
        fetchedAt: new Date().toISOString(),
        cached: false,
        items
      };
      newsCache.data = payload;
      newsCache.fetchedAtMs = Date.now();
      return payload;
    } finally {
      newsCache.inFlight = null;
    }
  })();

  return newsCache.inFlight;
}

function getShanghaiDateInfo() {
  const dateStr = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date());
  const [y, m, d] = dateStr.split('-').map(Number);
  const dayNumber = Math.floor(Date.UTC(y, m - 1, d) / 86400000);
  return { dateStr, dayNumber };
}

app.disable('x-powered-by');

app.use((req, res, next) => {
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

app.get('/healthz', (req, res) => {
  res.status(200).json({ ok: true });
});

app.get('/favicon.ico', (req, res) => {
  res.setHeader('Content-Type', 'image/svg+xml');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.status(200).send(FAVICON_SVG);
});

app.use('/api', (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});

app.get('/api/live/market-pulse', async (req, res) => {
  try {
    const forceRefresh = req.query.refresh === '1';
    const data = await loadMarketPulse(forceRefresh);
    res.status(200).json(data);
  } catch (err) {
    console.error('[api/live/market-pulse]', err.message);
    res.status(502).json({
      ok: false,
      error: '实时行情暂时获取失败，请稍后重试'
    });
  }
});

app.get('/api/live/news', async (req, res) => {
  try {
    const forceRefresh = req.query.refresh === '1';
    const data = await loadLiveNews(forceRefresh);
    res.status(200).json(data);
  } catch (err) {
    console.error('[api/live/news]', err.message);
    res.status(502).json({
      ok: false,
      error: '财经资讯暂时获取失败，请稍后重试'
    });
  }
});

app.get('/api/live/daily', (req, res) => {
  const { dateStr, dayNumber } = getShanghaiDateInfo();

  const articleId = typeof req.query.articleId === 'string' ? req.query.articleId.trim() : '';
  let todayArticle = articleId
    ? SPECIAL_ARTICLES.find((a) => a.id === articleId)
    : null;
  if (!todayArticle) {
    todayArticle = SPECIAL_ARTICLES[dayNumber % SPECIAL_ARTICLES.length];
  }

  const rawOffset = Number.parseInt(String(req.query.quizOffset ?? '0'), 10);
  const quizOffset = Number.isFinite(rawOffset) ? rawOffset : 0;
  const quizIndex = (((dayNumber + quizOffset) % DAILY_QUIZZES.length) + DAILY_QUIZZES.length) % DAILY_QUIZZES.length;
  const todayQuiz = DAILY_QUIZZES[quizIndex];

  res.status(200).json({
    ok: true,
    date: dateStr,
    todayArticle,
    todayQuiz,
    totalArticles: SPECIAL_ARTICLES.length,
    totalQuizzes: DAILY_QUIZZES.length
  });
});

app.get('/api/live/articles', (req, res) => {
  res.status(200).json({
    ok: true,
    total: SPECIAL_ARTICLES.length,
    articles: SPECIAL_ARTICLES
  });
});

app.use('/api', (req, res) => {
  res.status(404).json({ ok: false, error: 'API endpoint not found' });
});


// Graceful local-mode fallback when running open-source clone without Firebase config
const fsSync = require('fs');
const FIREBASE_BUNDLE_PATH = path.join(__dirname, 'public', 'firebase-client.js');
app.get('/firebase-client.js', (req, res, next) => {
  if (fsSync.existsSync(FIREBASE_BUNDLE_PATH)) return next();
  res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.status(200).send('window.FinCloudSync = null;');
});

app.use(express.static(path.join(__dirname, 'public'), {
  etag: true,
  maxAge: '1h',
  setHeaders(res, filePath) {
    if (filePath.endsWith('.html') || filePath.endsWith('manifest.json') || filePath.endsWith('sw.js')) {
      res.setHeader('Cache-Control', 'no-cache');
    }
  }
}));

app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(port, host, () => {
  console.log(`Server listening at http://localhost:${port}`);
});
