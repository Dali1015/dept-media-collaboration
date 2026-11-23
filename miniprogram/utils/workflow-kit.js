/**
 * 轻快精品包纯前端工具集：排班套餐模板、手机号提取、分派负荷与撞期计算、本周群播报生成。
 */
const schedule = require('./schedule');

const TASK_PRESET_PACKS = [
  {
    id: 'meeting_std',
    name: '会议标配（摄影 + 摄像）',
    desc: '适合讲座、论坛、座谈会，快速拉齐图文与现场录像机位',
    tasks: [
      {
        name: '活动现场摄影',
        category: 'photo',
        deliverables: ['photo'],
        mode: 'open_claim',
        quota: 1
      },
      {
        name: '活动全程摄像',
        category: 'video',
        deliverables: ['raw_video'],
        mode: 'open_claim',
        quota: 1
      }
    ]
  },
  {
    id: 'gala_full',
    name: '晚会全套（双摄 + 录像 + 剪辑）',
    desc: '适合大型文艺演出、颁奖典礼，一次建好拍摄与后期成片链条',
    tasks: [
      {
        name: '舞台主视觉摄影',
        category: 'photo',
        deliverables: ['photo'],
        mode: 'open_claim',
        quota: 2
      },
      {
        name: '全场机位摄像',
        category: 'video',
        deliverables: ['raw_video'],
        mode: 'open_claim',
        quota: 2
      },
      {
        name: '活动回顾剪辑',
        category: 'editing',
        deliverables: ['edited_video'],
        mode: 'open_claim',
        quota: 1
      }
    ]
  },
  {
    id: 'quick_photo',
    name: '单人快拍（摄影 1 人）',
    desc: '适合短平快采访、参观接待或小型仪式',
    tasks: [
      {
        name: '现场照片拍摄',
        category: 'photo',
        deliverables: ['photo'],
        mode: 'open_claim',
        quota: 1
      }
    ]
  },
  {
    id: 'outdoor_team',
    name: '户外赛事小组（双人整体 + 剪辑）',
    desc: '适合运动会、游园会等大跨度户外记录与集锦制作',
    tasks: [
      {
        name: '现场图文采风小组',
        category: 'composite',
        deliverables: ['photo', 'raw_video'],
        mode: 'open_claim',
        quota: 2
      },
      {
        name: '赛场集锦剪辑',
        category: 'editing',
        deliverables: ['edited_video'],
        mode: 'open_claim',
        quota: 1
      }
    ]
  }
];

function extractPhones(text) {
  const raw = String(text || '');
  if (!raw) return [];
  const re = /(?:^|[^\d])(1[3-9]\d{9})(?=$|[^\d])/g;
  const seen = {};
  const list = [];
  let m = re.exec(raw);
  while (m) {
    const num = m[1];
    if (!seen[num]) {
      seen[num] = true;
      list.push(num);
    }
    m = re.exec(raw);
  }
  return list;
}

function hasMemberInTask(task, memberId) {
  if (!task || !memberId) return false;
  if (
    Array.isArray(task.activeParticipantMemberIds) &&
    task.activeParticipantMemberIds.indexOf(memberId) >= 0
  ) {
    return true;
  }
  if (Array.isArray(task.activeParticipants)) {
    return task.activeParticipants.some((p) => p && p.memberId === memberId);
  }
  return false;
}

/** 计算每位候选干事的当前在办任务数与同日活动撞期状态，并按空闲优先排序。 */
function buildAssignCandidates(staffMembers, allTasks, targetTask, targetActivity) {
  const targetTime =
    (targetActivity && targetActivity.time) || (targetTask && targetTask.activityTime) || '';
  const targetParsed = schedule.parseDateTime(targetTime);
  const targetDateKey = targetParsed ? targetParsed.dateKey : '';
  const tasks = Array.isArray(allTasks) ? allTasks : [];

  const mapped = (staffMembers || []).map((m) => {
    const alreadyIn = hasMemberInTask(targetTask, m._id);
    let activeTaskCount = 0;
    let sameDayClash = false;
    let clashActivityName = '';

    tasks.forEach((t) => {
      if (!t || (targetTask && t._id === targetTask._id)) return;
      if (t.publishStatus !== 'published' || t.status === 'done') return;
      if (t.activityStatus === 'closed' || t.activityStatus === 'cancelled') return;
      if (!hasMemberInTask(t, m._id)) return;
      activeTaskCount += 1;
      if (targetDateKey && !sameDayClash) {
        const tp = schedule.parseDateTime(t.activityTime);
        if (tp && tp.dateKey === targetDateKey) {
          sameDayClash = true;
          clashActivityName = t.activityName || t.name || '';
        }
      }
    });

    let workloadLabel = '当前空闲';
    let workloadTone = 'idle';
    if (alreadyIn) {
      workloadLabel = '已在当前任务中';
      workloadTone = 'muted';
    } else if (sameDayClash) {
      workloadLabel = '同日已有拍摄 · 在办 ' + activeTaskCount + ' 项';
      workloadTone = 'danger';
    } else if (activeTaskCount > 0) {
      workloadLabel = '当前在办 ' + activeTaskCount + ' 项';
      workloadTone = activeTaskCount >= 2 ? 'warn' : 'normal';
    }

    return {
      _id: m._id,
      name: m.name || '',
      initial: (m.name || '?').slice(0, 1),
      alreadyIn,
      activeTaskCount,
      sameDayClash,
      clashActivityName,
      workloadLabel,
      workloadTone
    };
  });

  return mapped
    .map((item, idx) => ({ item, idx }))
    .sort((a, b) => {
      const ra = a.item.alreadyIn ? 1 : 0;
      const rb = b.item.alreadyIn ? 1 : 0;
      if (ra !== rb) return ra - rb;
      const ca = a.item.sameDayClash ? 1 : 0;
      const cb = b.item.sameDayClash ? 1 : 0;
      if (ca !== cb) return ca - cb;
      if (a.item.activeTaskCount !== b.item.activeTaskCount) {
        return a.item.activeTaskCount - b.item.activeTaskCount;
      }
      return a.idx - b.idx;
    })
    .map((wrap) => wrap.item);
}

/** 汇总未来 7 天已承接开放活动与招募缺口，生成适合直接粘贴微信群的排班播报文本。 */
function buildWeeklyBroadcast(activities, tasks, referenceDate) {
  const ref = referenceDate ? new Date(referenceDate) : new Date();
  const upcoming = (activities || [])
    .map((a) => {
      if (!a || a.closeStatus !== 'open') return null;
      const isAccepted = a.reviewStatus === 'accepted';
      if (!isAccepted) return null;
      const parsed = schedule.parseDateTime(a.time, ref);
      if (!parsed || parsed.diffDays < 0 || parsed.diffDays > 7) return null;
      return { activity: a, parsed };
    })
    .filter(Boolean)
    .sort((x, y) => x.parsed.timestamp - y.parsed.timestamp);

  if (!upcoming.length) {
    return { text: '', activityCount: 0, openGapCount: 0 };
  }

  const taskList = Array.isArray(tasks) ? tasks : [];
  let openGapCount = 0;
  const lines = ['【本周融媒拍摄安排预告】'];

  upcoming.forEach((entry, idx) => {
    const a = entry.activity;
    const p = entry.parsed;
    const dateStr = schedule.pad(p.month) + '-' + schedule.pad(p.day);
    const timeText = p.clock
      ? dateStr + ' ' + p.weekday + ' ' + p.clock
      : dateStr + ' ' + p.weekday;
    const placeText = a.place ? ' · ' + a.place : '';
    lines.push(idx + 1 + '. ' + a.name + '（' + timeText + placeText + '）');

    const actTasks = taskList.filter(
      (t) => t && t.activityId === a._id && t.publishStatus === 'published' && t.status !== 'done'
    );
    if (actTasks.length) {
      actTasks.forEach((t) => {
        let activeCount = 0;
        if (typeof t.activeCount === 'number') activeCount = t.activeCount;
        else if (Array.isArray(t.activeParticipantMemberIds)) {
          activeCount = t.activeParticipantMemberIds.length;
        }
        const quota = t.quota || 1;
        const remain = Math.max(0, quota - activeCount);
        if (t.mode === 'open_claim' && remain > 0) {
          openGapCount += remain;
          lines.push('   · ' + t.name + '（开放认领，还缺 ' + remain + ' 人）');
        } else if (t.mode === 'open_claim') {
          lines.push('   · ' + t.name + '（开放认领，已满员）');
        } else {
          lines.push('   · ' + t.name + '（已分派 ' + activeCount + '/' + quota + ' 人）');
        }
      });
    } else if (a.mediaRequirement) {
      lines.push('   · 影像需求：' + a.mediaRequirement);
    }
  });

  if (openGapCount > 0) {
    lines.push(
      '📌 本周共 ' +
        upcoming.length +
        ' 场活动待拍，尚缺 ' +
        openGapCount +
        ' 个开放席位，欢迎到小程序认领！'
    );
  } else {
    lines.push('📌 本周共 ' + upcoming.length + ' 场活动安排，详情请登录小程序查看。');
  }

  return {
    text: lines.join('\n'),
    activityCount: upcoming.length,
    openGapCount
  };
}

module.exports = {
  TASK_PRESET_PACKS,
  extractPhones,
  buildAssignCandidates,
  buildWeeklyBroadcast
};
