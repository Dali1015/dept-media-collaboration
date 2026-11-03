/**
 * CR004-FR-010：“保存并发布”首次发布前的草稿确认（纯函数，便于单元测试）。
 * 活动尚未首次发布且已有其他草稿时，须在任何写入前列出将一并发布的全部草稿（含本次新任务）。
 * 已首次发布（走范围新增）或没有其他草稿时不需确认。
 * F4：opts.reusedDraft 为真时，本次任务是重试复用的已有草稿，名单中标「草稿」而非「本次新建」。
 */

const MAX_NAMES = 8;

function planSaveAndPublish(activity, tasks, newTaskName, maxNames, opts) {
  const limit = Number.isInteger(maxNames) && maxNames > 0 ? maxNames : MAX_NAMES;
  if (!activity || activity.firstPublishedAt) {
    return { needConfirm: false, draftIds: [], names: [], total: 0, content: '' };
  }
  const drafts = (tasks || []).filter(
    (t) => t && t.activityId === activity._id && t.publishStatus === 'draft'
  );
  const draftIds = drafts.map((t) => t._id);
  const suffix = opts && opts.reusedDraft ? '（草稿）' : '（本次新建）';
  const names = drafts.map((t) => t.name || '未命名任务').concat(newTaskName + suffix);
  const total = names.length;
  if (!drafts.length) return { needConfirm: false, draftIds, names, total, content: '' };
  // 过长时截断已有草稿，本次新任务始终显示在末行，并注明省略数量与总数。
  let shown;
  if (total > limit) {
    const head = names.slice(0, limit - 1).map((n, i) => i + 1 + '. ' + n);
    shown = head.concat('…另有 ' + (total - limit) + ' 项草稿', total + '. ' + names[total - 1]);
  } else {
    shown = names.map((n, i) => i + 1 + '. ' + n);
  }
  const content =
    '本活动尚未发布，将一并发布以下全部 ' +
    total +
    ' 项任务：\n' +
    shown.join('\n') +
    '\n取消则不保存、不发布。';
  return { needConfirm: true, draftIds, names, total, content };
}

module.exports = { planSaveAndPublish, MAX_NAMES };
