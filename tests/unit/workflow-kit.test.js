const workflowKit = require('../../miniprogram/utils/workflow-kit');

let origComponent;
let origWx;

beforeEach(() => {
  origComponent = global.Component;
  origWx = global.wx;
});

afterEach(() => {
  if (origComponent === undefined) delete global.Component;
  else global.Component = origComponent;
  if (origWx === undefined) delete global.wx;
  else global.wx = origWx;
});

describe('utils/workflow-kit', () => {
  test('TASK_PRESET_PACKS 仅使用合法的类别、交付物、模式与名额', () => {
    expect(workflowKit.TASK_PRESET_PACKS.length).toBeGreaterThanOrEqual(4);
    const cats = ['photo', 'video', 'editing', 'composite'];
    const delivs = ['photo', 'raw_video', 'edited_video'];
    const modes = ['assigned', 'open_claim'];

    workflowKit.TASK_PRESET_PACKS.forEach((pack) => {
      expect(pack.id).toBeTruthy();
      expect(pack.name).toBeTruthy();
      expect(pack.tasks.length).toBeGreaterThan(0);
      pack.tasks.forEach((t) => {
        expect(cats).toContain(t.category);
        expect(t.deliverables.length).toBeGreaterThan(0);
        t.deliverables.forEach((d) => expect(delivs).toContain(d));
        expect(modes).toContain(t.mode);
        expect(Number.isInteger(t.quota) && t.quota >= 1).toBe(true);
      });
    });
  });

  test('extractPhones 准确提取去重 11 位手机号并过滤无效长数字', () => {
    const text = '联系张老师 13800138000 / 李同学13900139000，座机 88881234，重复 13800138000';
    expect(workflowKit.extractPhones(text)).toEqual(['13800138000', '13900139000']);
    expect(workflowKit.extractPhones('编号 138001380001')).toEqual([]);
    expect(workflowKit.extractPhones('')).toEqual([]);
  });

  test('buildAssignCandidates 汇总在办负荷、检测同日撞期并按空闲优先排序', () => {
    const staff = [
      { _id: 's1', name: '甲' },
      { _id: 's2', name: '乙' },
      { _id: 's3', name: '丙' },
      { _id: 's4', name: '丁' }
    ];
    const targetTask = {
      _id: 'tTarget',
      activityTime: '2026-11-12 14:00',
      activeParticipants: [{ memberId: 's1', name: '甲' }],
      activeParticipantMemberIds: ['s1']
    };
    const allTasks = [
      targetTask,
      {
        _id: 'tSameDay',
        name: '晚会摄影',
        activityName: '迎新晚会',
        activityTime: '2026-11-12 19:00',
        activityStatus: 'open',
        publishStatus: 'published',
        status: 'executing',
        activeParticipantMemberIds: ['s2']
      },
      {
        _id: 'tOther1',
        activityTime: '2026-11-15 10:00',
        activityStatus: 'open',
        publishStatus: 'published',
        status: 'pending_exec',
        activeParticipantMemberIds: ['s3']
      },
      {
        _id: 'tOther2',
        activityTime: '2026-11-16 10:00',
        activityStatus: 'open',
        publishStatus: 'published',
        status: 'returned',
        activeParticipantMemberIds: ['s3']
      },
      {
        _id: 'tDone',
        activityTime: '2026-11-12 09:00',
        activityStatus: 'open',
        publishStatus: 'published',
        status: 'done',
        activeParticipantMemberIds: ['s4']
      }
    ];

    const list = workflowKit.buildAssignCandidates(staff, allTasks, targetTask, {
      time: '2026-11-12 14:00'
    });
    expect(list.map((m) => m._id)).toEqual(['s4', 's3', 's2', 's1']);
    expect(list[0]).toMatchObject({
      activeTaskCount: 0,
      workloadTone: 'idle',
      workloadLabel: '当前空闲'
    });
    expect(list[1]).toMatchObject({
      activeTaskCount: 2,
      sameDayClash: false,
      workloadTone: 'warn'
    });
    expect(list[2]).toMatchObject({
      activeTaskCount: 1,
      sameDayClash: true,
      clashActivityName: '迎新晚会',
      workloadTone: 'danger'
    });
    expect(list[3]).toMatchObject({ alreadyIn: true, workloadTone: 'muted' });
  });

  test('buildWeeklyBroadcast 筛选未来 7 天活动并统计认领缺口', () => {
    const ref = new Date(2026, 10, 10, 9, 0, 0);
    const activities = [
      {
        _id: 'a1',
        name: '青年论坛',
        time: '2026-11-11 14:30',
        place: '报告厅',
        closeStatus: 'open',
        reviewStatus: 'accepted'
      },
      {
        _id: 'a2',
        name: '歌咏比赛',
        time: '2026-11-15 19:00',
        place: '大礼堂',
        closeStatus: 'open',
        reviewStatus: 'accepted'
      },
      {
        _id: 'aFar',
        name: '月末表彰',
        time: '2026-11-25 10:00',
        closeStatus: 'open',
        reviewStatus: 'accepted'
      },
      {
        _id: 'aDraft',
        name: '未提交草案',
        time: '2026-11-12 10:00',
        closeStatus: 'open',
        reviewStatus: 'draft'
      }
    ];
    const tasks = [
      {
        _id: 't1',
        activityId: 'a1',
        name: '主视觉摄影',
        mode: 'open_claim',
        quota: 3,
        activeCount: 1,
        publishStatus: 'published',
        status: 'pending_exec'
      },
      {
        _id: 't2',
        activityId: 'a2',
        name: '现场摄像',
        mode: 'open_claim',
        quota: 2,
        activeCount: 2,
        publishStatus: 'published',
        status: 'executing'
      }
    ];

    const res = workflowKit.buildWeeklyBroadcast(activities, tasks, ref);
    expect(res.activityCount).toBe(2);
    expect(res.openGapCount).toBe(2);
    expect(res.text).toContain('【本周融媒拍摄安排预告】');
    expect(res.text).toContain('还缺 2 人');
    expect(res.text).toContain('已满员');
    expect(res.text).not.toContain('月末表彰');
    expect(res.text).not.toContain('未提交草案');

    expect(workflowKit.buildWeeklyBroadcast([], [], ref)).toEqual({
      text: '',
      activityCount: 0,
      openGapCount: 0
    });
  });
});

describe('custom-tab-bar 触感与再点回顶', () => {
  test('点击已选中 Tab 时触发震动并平滑滚回顶部；点击其他 Tab 触发 switchTab', () => {
    let def;
    global.Component = (d) => {
      def = d;
    };
    const vibrateShort = jest.fn();
    const pageScrollTo = jest.fn();
    const switchTab = jest.fn();
    global.wx = { vibrateShort, pageScrollTo, switchTab };

    jest.isolateModules(() => {
      require('../../miniprogram/custom-tab-bar/index');
    });

    const instance = {
      data: {
        items: [
          { pagePath: 'pages/activities/activities', text: '活动' },
          { pagePath: 'pages/tasks/tasks', text: '任务' }
        ],
        route: 'pages/activities/activities'
      }
    };

    def.methods.onSelect.call(instance, { currentTarget: { dataset: { index: 0 } } });
    expect(vibrateShort).toHaveBeenCalledWith({ type: 'light' });
    expect(pageScrollTo).toHaveBeenCalledWith({ scrollTop: 0, duration: 240 });
    expect(switchTab).not.toHaveBeenCalled();

    def.methods.onSelect.call(instance, { currentTarget: { dataset: { index: 1 } } });
    expect(switchTab).toHaveBeenCalledWith({ url: '/pages/tasks/tasks' });
  });
});

test('本周播报不包含尚未承接的补充需求', () => {
  const activities = [
    {
      _id: 'pending-supplement',
      type: 'supplement',
      name: '尚未承接补充需求',
      time: '2026-11-11 14:30',
      closeStatus: 'open',
      reviewStatus: 'pending_review'
    }
  ];
  const res = workflowKit.buildWeeklyBroadcast(activities, [], new Date(2026, 10, 10));
  expect(res.activityCount).toBe(0);
  expect(res.text).toBe('');
});
