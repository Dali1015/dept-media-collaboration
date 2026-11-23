const schedule = require('../../miniprogram/utils/schedule');
const { parseNoticeText } = require('../../miniprogram/utils/notice-parser');
const subscribe = require('../../miniprogram/utils/subscribe');
const haptics = require('../../miniprogram/utils/haptics');
const session = require('../../miniprogram/utils/session');

let origWx;
let origGetApp;

beforeEach(() => {
  origWx = global.wx;
  origGetApp = global.getApp;
});

afterEach(() => {
  if (origWx === undefined) delete global.wx;
  else global.wx = origWx;
  if (origGetApp === undefined) delete global.getApp;
  else global.getApp = origGetApp;
});

describe('utils/schedule', () => {
  test('parseDateTime 解析完整时间、缺省年份及相对标签', () => {
    const ref = new Date(2026, 10, 10, 9, 0, 0);
    const today = schedule.parseDateTime('2026-11-10 14:30', ref);
    expect(today).toMatchObject({
      dateKey: '2026-11-10',
      monthShort: '11月',
      dayText: '10',
      clock: '14:30',
      relativeLabel: '今天',
      isToday: true,
      isPast: false
    });

    const tomorrow = schedule.parseDateTime('11-11 09:00', ref);
    expect(tomorrow).toMatchObject({
      dateKey: '2026-11-11',
      relativeLabel: '明天',
      clock: '09:00',
      isToday: false,
      isPast: false
    });

    const yesterday = schedule.parseDateTime('2026-11-09', ref);
    expect(yesterday).toMatchObject({
      dateKey: '2026-11-09',
      clock: '',
      relativeLabel: '昨天',
      isPast: true
    });

    expect(schedule.parseDateTime('2026-02-31', ref)).toBeNull();
    expect(schedule.parseDateTime('', ref)).toBeNull();
  });

  test('formatRelativeTime 按本地日期输出相对时间文案', () => {
    const ref = new Date(2026, 10, 10, 15, 0, 0);
    expect(schedule.formatRelativeTime(new Date(2026, 10, 10, 14, 59, 40), ref)).toBe('刚刚');
    expect(schedule.formatRelativeTime(new Date(2026, 10, 10, 14, 48, 0), ref)).toBe('12 分钟前');
    expect(schedule.formatRelativeTime(new Date(2026, 10, 10, 8, 5, 0), ref)).toBe('今天 08:05');
    expect(schedule.formatRelativeTime(new Date(2026, 10, 9, 19, 30, 0), ref)).toBe('昨天 19:30');
    expect(schedule.formatRelativeTime(new Date(2026, 9, 20, 10, 15, 0), ref)).toBe('10-20 10:15');
  });

  test('buildMonthGrid 生成周一对齐网格并标记本日与计数', () => {
    const ref = new Date(2026, 10, 10, 9, 0, 0);
    const cells = schedule.buildMonthGrid(2026, 11, { '2026-11-10': 2 }, ref);
    expect(cells.length % 7).toBe(0);
    expect(cells.filter((c) => !c.empty)).toHaveLength(30);
    const cell = cells.find((c) => c.dateKey === '2026-11-10');
    expect(cell).toMatchObject({ day: 10, count: 2, isToday: true });
  });

  test('detectClashes 识别同日 ±2 小时已承接/待审活动并忽略取消、拒绝与排除项', () => {
    const activities = [
      {
        _id: 'a1',
        name: '开幕式',
        time: '2026-11-10 14:00',
        place: '礼堂',
        closeStatus: 'open',
        reviewStatus: 'accepted'
      },
      {
        _id: 'a2',
        name: '晚间活动',
        time: '2026-11-10 19:00',
        closeStatus: 'open',
        reviewStatus: 'accepted'
      },
      {
        _id: 'a3',
        name: '已取消',
        time: '2026-11-10 14:30',
        closeStatus: 'cancelled',
        reviewStatus: 'accepted'
      },
      {
        _id: 'a4',
        name: '已拒绝',
        time: '2026-11-10 14:30',
        closeStatus: 'open',
        reviewStatus: 'rejected'
      }
    ];
    const hits = schedule.detectClashes('2026-11-10 15:00', activities);
    expect(hits.map((x) => x._id)).toEqual(['a1']);
    expect(schedule.detectClashes('2026-11-10 15:00', activities, 'a1')).toEqual([]);
  });
});

describe('utils/notice-parser', () => {
  test('解析结构化标签微信通知文本', () => {
    const text = [
      '活动名称：校园十佳歌手决赛',
      '活动时间：2026-11-15 19:00',
      '活动地点：大礼堂',
      '主办部门：校团委',
      '影像需求：现场照片、剪辑成片',
      '拍摄重点：选手特写与颁奖环节',
      '交付截止：2026-11-18',
      '联系人：李老师 13800138000'
    ].join('\n');
    const res = parseNoticeText(text, new Date(2026, 10, 10, 10, 0, 0));
    expect(res.matchedCount).toBeGreaterThanOrEqual(8);
    expect(res.fields).toMatchObject({
      name: '校园十佳歌手决赛',
      timeDate: '2026-11-15',
      timeClock: '19:00',
      time: '2026-11-15 19:00',
      place: '大礼堂',
      host: '校团委',
      mediaRequirement: '现场照片、剪辑成片',
      shootingFocus: '选手特写与颁奖环节',
      deliverDeadline: '2026-11-18',
      externalContact: '李老师 13800138000'
    });
  });

  test('解析口语化单段群消息并推断日期与形式', () => {
    const ref = new Date(2026, 10, 9, 10, 0, 0);
    const msg =
      '下周三 14:30 在学术报告厅举办青年论坛，由党委宣传部主办，' +
      '需要现场照片和现场视频，重点拍嘉宾演讲特写。联系王同学 13912345678';
    const res = parseNoticeText(msg, ref);
    expect(res.fields).toMatchObject({
      timeDate: '2026-11-18',
      timeClock: '14:30',
      time: '2026-11-18 14:30',
      place: '学术报告厅',
      host: '党委宣传部',
      form: '会议论坛',
      mediaRequirement: '现场照片、现场视频',
      externalContact: '王同学 13912345678'
    });
    expect(res.fields.shootingFocus).toContain('嘉宾演讲特写');
  });

  test('空文本安全返回零匹配', () => {
    expect(parseNoticeText('')).toEqual({ fields: {}, matchedCount: 0, matchedLabels: [] });
  });
});

describe('utils/subscribe & haptics & session', () => {
  test('subscribe 默认空模板静默跳过；配置后去重请求', async () => {
    const requestSubscribeMessage = jest.fn(({ success }) => success({ 'tmpl-1': 'accept' }));
    global.wx = {
      getStorageSync: jest.fn(() => null),
      requestSubscribeMessage
    };
    await expect(subscribe.requestSubscribe(['joinReview'])).resolves.toEqual({
      skipped: true,
      configured: false
    });
    expect(requestSubscribeMessage).not.toHaveBeenCalled();

    global.wx.getStorageSync = jest.fn(() => ({
      joinReview: 'tmpl-1',
      activityReview: 'tmpl-1',
      taskUpdate: 'tmpl-2'
    }));
    const res = await subscribe.requestSubscribe(['joinReview', 'activityReview', 'taskUpdate']);
    expect(requestSubscribeMessage).toHaveBeenCalledWith(
      expect.objectContaining({ tmplIds: ['tmpl-1', 'tmpl-2'] })
    );
    expect(res).toMatchObject({ skipped: false, ok: true });
  });

  test('haptics 缺失 wx 时不抛错，真机 API 存在时触发对应震动', () => {
    delete global.wx;
    expect(() => {
      haptics.light();
      haptics.medium();
    }).not.toThrow();

    const vibrateShort = jest.fn();
    global.wx = { vibrateShort };
    haptics.light();
    haptics.medium();
    expect(vibrateShort).toHaveBeenNthCalledWith(1, { type: 'light' });
    expect(vibrateShort).toHaveBeenNthCalledWith(2, { type: 'medium' });
  });

  test('session.openTaskExitReview 写入待跳活动与任务并切回任务工作台', () => {
    const app = { globalData: {} };
    const switchTab = jest.fn();
    global.getApp = () => app;
    global.wx = { switchTab };
    session.openTaskExitReview('act-1', 'task-1');
    expect(app.globalData.pendingTaskActivityId).toBe('act-1');
    expect(app.globalData.pendingOpenExitTaskId).toBe('task-1');
    expect(switchTab).toHaveBeenCalledWith({ url: '/pages/tasks/tasks' });
  });
});
