/**
 * 微信群活动通知文本智能拆单器（纯本地规则解析，零外部请求）。
 * 支持显式字段标签（如“时间：...”）及自然口语消息（如“下周三 14:30 在报告厅...”）。
 */

const CN_WEEK = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 7, 天: 7 };

function pad(n) {
  return n < 10 ? '0' + n : String(n);
}

function formatDate(d) {
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
}

function cleanValue(v) {
  return String(v || '')
    .replace(/^[：:\s]+/, '')
    .replace(/[。；;，,\s]+$/, '')
    .trim();
}

function extractLabeled(lines, keys) {
  for (const line of lines) {
    for (const k of keys) {
      const re = new RegExp('^(?:【|\\[)?' + k + '(?:】|\\])?[：:\\s]+(.+)$');
      const m = line.match(re);
      if (m && m[1]) return cleanValue(m[1]);
    }
  }
  return '';
}

function resolveClock(str) {
  if (!str) return '';
  let m = str.match(/(\d{1,2})\s*[:：]\s*(\d{2})/);
  if (m) {
    let h = Number(m[1]);
    const min = Number(m[2]);
    if (/(下午|晚上|傍晚|午后)/.test(str) && h >= 1 && h < 12) h += 12;
    if (h >= 0 && h <= 23 && min >= 0 && min <= 59) return pad(h) + ':' + pad(min);
  }
  m = str.match(/(上午|早上|下午|晚上|傍晚|中午)?\s*(\d{1,2})\s*[点时](半|(\d{1,2})\s*分?)?/);
  if (m) {
    let h = Number(m[2]);
    const min = m[3] === '半' ? 30 : m[4] ? Number(m[4]) : 0;
    if (/(下午|晚上|傍晚)/.test(m[1] || '') && h >= 1 && h < 12) h += 12;
    if (h >= 0 && h <= 23 && min >= 0 && min <= 59) return pad(h) + ':' + pad(min);
  }
  return '';
}

function resolveDate(str, ref) {
  if (!str) return '';
  let m = str.match(/(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?/);
  if (m) {
    return m[1] + '-' + pad(Number(m[2])) + '-' + pad(Number(m[3]));
  }
  m = str.match(/(\d{1,2})[-/.月](\d{1,2})日?/);
  if (m) {
    const mon = Number(m[1]);
    const day = Number(m[2]);
    if (mon >= 1 && mon <= 12 && day >= 1 && day <= 31) {
      return ref.getFullYear() + '-' + pad(mon) + '-' + pad(day);
    }
  }
  if (/明天/.test(str)) {
    const d = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate() + 1);
    return formatDate(d);
  }
  if (/后天/.test(str)) {
    const d = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate() + 2);
    return formatDate(d);
  }
  if (/今天/.test(str)) {
    return formatDate(ref);
  }
  m = str.match(/(下|本|这)?(?:周|星期)([一二三四五六日天])/);
  if (m) {
    const targetDow = CN_WEEK[m[2]];
    const curDow = ref.getDay() === 0 ? 7 : ref.getDay();
    let delta = targetDow - curDow;
    if (m[1] === '下') delta += 7;
    else if (!m[1] && delta < 0) delta += 7;
    const d = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate() + delta);
    return formatDate(d);
  }
  return '';
}

function guessForm(text) {
  if (/(晚会|演出|歌手|迎新|音乐会|汇演|颁奖)/.test(text)) return '晚会演出';
  if (/(讲座|论坛|报告|会议|大会|座谈|研讨|宣讲)/.test(text)) return '会议论坛';
  if (/(采访|专访|访谈)/.test(text)) return '人物专访';
  if (/(运动会|比赛|赛事|志愿|户外|游园)/.test(text)) return '户外活动';
  return '';
}

function guessMediaRequirement(text) {
  const hits = [];
  if (/(摄影|拍照|照片|图集|定妆照|合影)/.test(text)) hits.push('现场照片');
  if (/(摄像|录像|视频|全程录制|跟拍)/.test(text)) hits.push('现场视频');
  if (/(剪辑|成片|宣传片|快剪|vlog|微视频)/i.test(text)) hits.push('剪辑成片');
  if (/(航拍|无人机)/.test(text)) hits.push('航拍画面');
  return hits.join('、');
}

function parseNoticeText(rawText, referenceDate) {
  const raw = String(rawText || '').trim();
  const ref = referenceDate ? new Date(referenceDate) : new Date();
  if (!raw) return { fields: {}, matchedCount: 0, matchedLabels: [] };

  const lines = raw
    .split(/[\r\n]+/)
    .map((l) => l.trim())
    .filter(Boolean);
  const fields = {};
  const matchedLabels = [];
  const mark = (key, label, value) => {
    if (!value) return;
    fields[key] = value;
    matchedLabels.push(label);
  };

  // 1. 活动名称
  let name = extractLabeled(lines, ['活动名称', '活动主题', '活动', '主题', '名称']);
  if (!name) {
    const q = raw.match(/[《“「]([^》”」]{2,40})[》”」]/);
    if (q) name = cleanValue(q[1]);
  }
  if (!name) {
    const noticeMatch = raw.match(/关于(?:举办|开展|召开)?(.{2,36}?)的通知/);
    if (noticeMatch) name = cleanValue(noticeMatch[1]);
  }
  if (!name && lines[0] && lines[0].length <= 36 && !/[：:]/.test(lines[0])) {
    name = cleanValue(lines[0]);
  }
  mark('name', '活动名称', name);

  // 2. 活动时间
  const timeLine = extractLabeled(lines, ['活动时间', '时间', '日期']);
  const timeDate = resolveDate(timeLine || raw, ref);
  const timeClock = resolveClock(timeLine || raw);
  if (timeDate) {
    fields.timeDate = timeDate;
    if (timeClock) {
      fields.timeClock = timeClock;
      fields.time = timeDate + ' ' + timeClock;
    } else {
      fields.time = timeDate;
    }
    matchedLabels.push('活动时间');
  } else if (timeClock) {
    fields.timeClock = timeClock;
    matchedLabels.push('时刻');
  }

  // 3. 活动地点
  let place = extractLabeled(lines, ['活动地点', '地点', '场地', '位置']);
  if (!place) {
    const pm = raw.match(/在([A-Za-z0-9\u4e00-\u9fa5（）()-]{2,22}?)(?:举办|召开|开展|举行|进行)/);
    if (pm) place = cleanValue(pm[1]);
  }
  mark('place', '活动地点', place);

  // 4. 主办部门
  let host = extractLabeled(lines, ['主办部门', '主办单位', '主办方', '主办', '承办单位', '承办']);
  if (!host) {
    const hm = raw.match(/由([A-Za-z0-9\u4e00-\u9fa5、]{2,22}?)(?:主办|承办)/);
    if (hm) host = cleanValue(hm[1]);
  }
  mark('host', '主办部门', host);

  // 5. 活动形式
  const form = extractLabeled(lines, ['活动形式', '形式']) || guessForm(raw);
  mark('form', '活动形式', form);

  // 6. 影像需求
  const mediaRequirement =
    extractLabeled(lines, ['影像需求', '拍摄需求', '宣传需求', '需求']) ||
    guessMediaRequirement(raw);
  mark('mediaRequirement', '影像需求', mediaRequirement);

  // 7. 拍摄重点
  let shootingFocus = extractLabeled(lines, ['拍摄重点', '重点拍摄', '重点', '注意事项', '备注']);
  if (!shootingFocus) {
    const fm = raw.match(/(?:重点拍|需要重点关注|重点捕捉)([^。；;\n]{2,60})/);
    if (fm) shootingFocus = cleanValue(fm[1]);
  }
  mark('shootingFocus', '拍摄重点', shootingFocus);

  // 8. 素材用途
  const mediaUsage = extractLabeled(lines, ['素材用途', '用途']);
  mark('mediaUsage', '素材用途', mediaUsage);

  // 9. 交付截止
  let deliverDeadline = extractLabeled(lines, ['交付截止', '交稿截止', '截止时间', '截止']);
  if (!deliverDeadline) {
    const dm = raw.match(
      /((?:本周|下周)?[一二三四五六日天]|明天|后天|\d{4}[-/.年]\d{1,2}[-/.月]\d{1,2}日?|\d{1,2}[-/.月]\d{1,2}日?)\s*前(?:交|提交|交付)/
    );
    if (dm) deliverDeadline = cleanValue(dm[1] + '前');
  }
  if (deliverDeadline) {
    const dlDate = resolveDate(deliverDeadline, ref);
    fields.deliverDeadline = dlDate || deliverDeadline;
    if (dlDate) fields.deliverDeadlineDate = dlDate;
    matchedLabels.push('交付截止');
  }

  // 10. 外部对接信息
  let externalContact = extractLabeled(lines, [
    '外部对接',
    '对接人',
    '现场联系',
    '联系人',
    '联系方式'
  ]);
  if (!externalContact) {
    const cm = raw.match(/(?:联系|找)\s*([\u4e00-\u9fa5]{1,5}(?:老师|同学)?\s*1[3-9]\d{9})/);
    if (cm) externalContact = cleanValue(cm[1]);
    else {
      const phoneMatch = raw.match(/1[3-9]\d{9}/);
      if (phoneMatch) externalContact = phoneMatch[0];
    }
  }
  mark('externalContact', '外部对接', externalContact);

  return {
    fields,
    matchedCount: matchedLabels.length,
    matchedLabels
  };
}

module.exports = { parseNoticeText };
