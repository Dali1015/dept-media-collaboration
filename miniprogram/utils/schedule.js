/**
 * 日期解析、相对时间文案、排期月历网格及智能撞期雷达。
 * 纯函数实现，兼容 YYYY-MM-DD HH:mm / YYYY-MM-DD / MM-DD HH:mm 等常见格式。
 */

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

function pad(n) {
  return n < 10 ? '0' + n : String(n);
}

function parseDateTime(raw, referenceDate) {
  const text = String(raw || '').trim();
  if (!text) return null;
  const ref = referenceDate ? new Date(referenceDate) : new Date();
  let year;
  let month;
  let day;
  let hour = 0;
  let minute = 0;
  let hasClock = false;

  let m = text.match(/^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?(?:[ T]+(\d{1,2}):(\d{1,2}))?/);
  if (m) {
    year = Number(m[1]);
    month = Number(m[2]);
    day = Number(m[3]);
    if (m[4] !== undefined && m[5] !== undefined) {
      hour = Number(m[4]);
      minute = Number(m[5]);
      hasClock = true;
    }
  } else {
    m = text.match(/^(\d{1,2})[-/.月](\d{1,2})日?(?:[ T]+(\d{1,2}):(\d{1,2}))?/);
    if (!m) return null;
    year = ref.getFullYear();
    month = Number(m[1]);
    day = Number(m[2]);
    if (m[3] !== undefined && m[4] !== undefined) {
      hour = Number(m[3]);
      minute = Number(m[4]);
      hasClock = true;
    }
  }

  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) return null;
  const d = new Date(year, month - 1, day, hour, minute, 0, 0);
  if (isNaN(d.getTime()) || d.getMonth() !== month - 1 || d.getDate() !== day) return null;

  const todayStart = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate()).getTime();
  const targetStart = new Date(year, month - 1, day).getTime();
  const diffDays = Math.round((targetStart - todayStart) / 86400000);

  let relativeLabel = '';
  if (diffDays === 0) relativeLabel = '今天';
  else if (diffDays === 1) relativeLabel = '明天';
  else if (diffDays === 2) relativeLabel = '后天';
  else if (diffDays === -1) relativeLabel = '昨天';
  else if (diffDays > 2 && diffDays <= 14) relativeLabel = diffDays + ' 天后';
  else if (diffDays < -1 && diffDays >= -7) relativeLabel = Math.abs(diffDays) + ' 天前';

  const clock = hasClock ? pad(hour) + ':' + pad(minute) : '';
  return {
    dateKey: year + '-' + pad(month) + '-' + pad(day),
    year,
    month,
    day,
    monthShort: month + '月',
    dayText: pad(day),
    clock,
    weekday: WEEKDAYS[d.getDay()],
    relativeLabel,
    isToday: diffDays === 0,
    isPast: diffDays < 0,
    diffDays,
    timestamp: d.getTime()
  };
}

function formatRelativeTime(dateInput, referenceDate) {
  if (!dateInput) return '';
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (isNaN(d.getTime())) return '';
  const ref = referenceDate ? new Date(referenceDate) : new Date();
  const diffMs = ref.getTime() - d.getTime();
  if (diffMs >= 0 && diffMs < 60 * 1000) return '刚刚';
  if (diffMs >= 0 && diffMs < 60 * 60 * 1000) {
    return Math.max(1, Math.floor(diffMs / 60000)) + ' 分钟前';
  }
  const todayStart = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate()).getTime();
  const targetStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const dayDiff = Math.round((targetStart - todayStart) / 86400000);
  const hhmm = pad(d.getHours()) + ':' + pad(d.getMinutes());
  if (dayDiff === 0) return '今天 ' + hhmm;
  if (dayDiff === -1) return '昨天 ' + hhmm;
  if (d.getFullYear() === ref.getFullYear()) {
    return pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + hhmm;
  }
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
}

/** 生成周一至周日对齐的月历网格数组。 */
function buildMonthGrid(year, month, countByDate, referenceDate) {
  const counts = countByDate || {};
  const ref = referenceDate ? new Date(referenceDate) : new Date();
  const todayKey = ref.getFullYear() + '-' + pad(ref.getMonth() + 1) + '-' + pad(ref.getDate());
  const firstWeekday = (new Date(year, month - 1, 1).getDay() + 6) % 7;
  const daysInMonth = new Date(year, month, 0).getDate();
  const cells = [];

  for (let i = 0; i < firstWeekday; i++) {
    cells.push({ key: 'pad-s-' + i, empty: true, dateKey: '', day: '', count: 0 });
  }
  for (let day = 1; day <= daysInMonth; day++) {
    const dateKey = year + '-' + pad(month) + '-' + pad(day);
    cells.push({
      key: dateKey,
      empty: false,
      dateKey,
      day,
      count: counts[dateKey] || 0,
      isToday: dateKey === todayKey
    });
  }
  const rem = cells.length % 7;
  if (rem > 0) {
    for (let i = 0; i < 7 - rem; i++) {
      cells.push({ key: 'pad-e-' + i, empty: true, dateKey: '', day: '', count: 0 });
    }
  }
  return cells;
}

/** 撞期雷达：检测同日窗口期内（默认 ±120 分钟）的其他有效活动。 */
function detectClashes(timeStr, activities, excludeId, windowMinutes) {
  const target = parseDateTime(timeStr);
  if (!target) return [];
  const winMs = (typeof windowMinutes === 'number' ? windowMinutes : 120) * 60 * 1000;
  return (activities || [])
    .filter((a) => {
      if (!a || (excludeId && a._id === excludeId)) return false;
      if (a.closeStatus === 'closed' || a.closeStatus === 'cancelled') return false;
      if (a.reviewStatus === 'rejected') return false;
      const cand = parseDateTime(a.time);
      if (!cand || cand.dateKey !== target.dateKey) return false;
      if (!target.clock || !cand.clock) return true;
      return Math.abs(cand.timestamp - target.timestamp) <= winMs;
    })
    .map((a) => ({
      _id: a._id,
      name: a.name || '',
      time: a.time || '',
      place: a.place || '',
      reviewStatus: a.reviewStatus || ''
    }));
}

module.exports = {
  pad,
  parseDateTime,
  formatRelativeTime,
  buildMonthGrid,
  detectClashes
};
