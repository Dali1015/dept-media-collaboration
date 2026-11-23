const session = require('../../utils/session');
const guidanceSvc = require('../../services/guidance');
const haptics = require('../../utils/haptics');

const STATUS_LABELS = { draft: '草稿', enabled: '已启用', disabled: '已停用' };

function friendly(code) {
  const map = {
    AUTH_DENIED: '无权限操作',
    AUTH_NOT_BOUND: '尚未登录',
    GUIDE_TYPE_INVALID: '指导类型不可用',
    GUIDE_TEMPLATE_INVALID: '模板内容不完整或顺序重复',
    GUIDE_MISSING_SAMPLE: '每个关键画面至少需要一张已核验真实样片',
    GUIDE_BAD_STATE: '当前模板状态不允许该操作',
    GEN_INTERNAL: '操作失败，请重试'
  };
  return map[code] || '操作失败，请重试';
}

function blankFrame() {
  return {
    frameId: '',
    title: '',
    description: '',
    checklistText: '',
    sampleFileId: '',
    sampleNote: '',
    sampleVerified: false
  };
}

function frameToUi(frame) {
  const sample = (frame.samples || [])[0] || {};
  return {
    frameId: frame.frameId || '',
    title: frame.title || '',
    description: frame.description || '',
    checklistText: (frame.checklistItems || []).map((c) => c.text).join('\n'),
    sampleFileId: sample.fileId || '',
    sampleNote: sample.sourceNote || '',
    sampleVerified: !!(sample.verifiedBy && sample.verifiedAt)
  };
}

function frameToApi(frame, index) {
  const lines = (frame.checklistText || '')
    .split(/\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
  return {
    frameId: frame.frameId || null,
    order: index + 1,
    title: (frame.title || '').trim(),
    description: (frame.description || '').trim(),
    checklistItems: lines.map((text) => ({ text })),
    samples: frame.sampleFileId
      ? [
          {
            fileId: frame.sampleFileId,
            sourceNote: (frame.sampleNote || '').trim() || null,
            verified: !!frame.sampleVerified
          }
        ]
      : []
  };
}

function scrollToEditor() {
  if (typeof wx !== 'undefined' && typeof wx.pageScrollTo === 'function') {
    setTimeout(() => {
      wx.pageScrollTo({ selector: '#template-editor', duration: 280 });
    }, 60);
  }
}

Page(
  session.withGuard('maintainGuidance', {
    data: {
      loading: false,
      saving: false,
      types: [],
      typeIndex: -1,
      typeLabel: '',
      templates: [],
      editing: false,
      editingId: '',
      name: '',
      frames: [blankFrame()],
      typeSheetOpen: false,
      typeCreating: false,
      newTypeName: ''
    },

    onShow() {
      return this.loadTypes();
    },

    onPullDownRefresh() {
      return this.loadTypes().finally(() => wx.stopPullDownRefresh());
    },

    noop() {},

    onPreviewSample(e) {
      const url = e.currentTarget.dataset.url;
      if (!url || !wx.previewImage) return;
      wx.previewImage({ current: url, urls: [url] });
    },

    async loadTypes() {
      this.setData({ loading: true });
      try {
        const res = await guidanceSvc.listTypes();
        const types = (res.types || []).filter((t) => t.status === 'active' || !t.status);
        this.setData({ types });
        if (types.length && this.data.typeIndex < 0) {
          this.setData({ typeIndex: 0, typeLabel: types[0].name });
        }
        if (this.data.typeIndex >= 0 && types[this.data.typeIndex]) {
          const selected = types[this.data.typeIndex];
          this.setData({ typeLabel: selected.name });
          await this.loadTemplates(selected._id);
        }
      } catch (e) {
        wx.showToast({ title: friendly(e.code), icon: 'none' });
      } finally {
        this.setData({ loading: false });
      }
    },

    async loadTemplates(typeId) {
      try {
        const res = await guidanceSvc.listTemplates({ typeId });
        const templates = (res.templates || []).map((t) => ({
          ...t,
          statusLabel: STATUS_LABELS[t.status] || t.status,
          frameCount: (t.frames || []).length
        }));
        this.setData({ templates });
      } catch (e) {
        wx.showToast({ title: friendly(e.code), icon: 'none' });
      }
    },

    selectTypeByIndex(index) {
      const type = this.data.types[index];
      this.setData({
        typeIndex: index,
        typeLabel: type ? type.name : '',
        editing: false,
        templates: []
      });
      if (type) this.loadTemplates(type._id);
    },

    onPickType(e) {
      this.selectTypeByIndex(Number(e.detail.value));
    },

    onTapTypeChip(e) {
      haptics.light();
      this.selectTypeByIndex(Number(e.currentTarget.dataset.index));
    },

    onCreateType() {
      this.setData({ typeSheetOpen: true, newTypeName: '' });
    },

    onCloseTypeSheet() {
      if (this.data.typeCreating) return;
      this.setData({ typeSheetOpen: false, newTypeName: '' });
    },

    onNewTypeInput(e) {
      this.setData({ newTypeName: e.detail.value });
    },

    async onConfirmCreateType() {
      if (this.data.typeCreating) return;
      const name = (this.data.newTypeName || '').trim();
      if (!name) {
        wx.showToast({ title: '请输入类型名称', icon: 'none' });
        return;
      }
      this.setData({ typeCreating: true });
      try {
        await guidanceSvc.createType(name);
        haptics.medium();
        wx.showToast({ title: '已创建类型', icon: 'success' });
        this.setData({
          typeSheetOpen: false,
          newTypeName: '',
          typeIndex: -1,
          typeLabel: ''
        });
        await this.loadTypes();
      } catch (err) {
        wx.showToast({ title: friendly(err.code), icon: 'none' });
      } finally {
        this.setData({ typeCreating: false });
      }
    },

    onNewTemplate() {
      if (this.data.typeIndex < 0) {
        wx.showToast({ title: '请先选择指导类型', icon: 'none' });
        return;
      }
      this.setData({ editing: true, editingId: '', name: '', frames: [blankFrame()] });
      scrollToEditor();
    },

    onEditTemplate(e) {
      const id = e.currentTarget.dataset.id;
      const t = this.data.templates.find((x) => x._id === id);
      if (!t) return;
      this.setData({
        editing: true,
        editingId: id,
        name: t.name || '',
        frames: (t.frames || []).length ? t.frames.map(frameToUi) : [blankFrame()]
      });
      scrollToEditor();
    },

    onCancelEdit() {
      this.setData({ editing: false, editingId: '', name: '', frames: [blankFrame()] });
    },

    onNameInput(e) {
      this.setData({ name: e.detail.value });
    },

    onFrameInput(e) {
      const index = Number(e.currentTarget.dataset.index);
      const field = e.currentTarget.dataset.field;
      this.setData({ ['frames[' + index + '].' + field]: e.detail.value });
    },

    onToggleVerified(e) {
      const index = Number(e.currentTarget.dataset.index);
      const cur = !!(this.data.frames[index] && this.data.frames[index].sampleVerified);
      haptics.light();
      this.setData({ ['frames[' + index + '].sampleVerified']: !cur });
    },

    onAddFrame() {
      haptics.light();
      this.setData({ frames: this.data.frames.concat([blankFrame()]) });
    },

    onMoveFrameUp(e) {
      const index = Number(e.currentTarget.dataset.index);
      if (index <= 0) return;
      const frames = this.data.frames.slice();
      const tmp = frames[index - 1];
      frames[index - 1] = frames[index];
      frames[index] = tmp;
      haptics.light();
      this.setData({ frames });
    },

    onMoveFrameDown(e) {
      const index = Number(e.currentTarget.dataset.index);
      if (index < 0 || index >= this.data.frames.length - 1) return;
      const frames = this.data.frames.slice();
      const tmp = frames[index + 1];
      frames[index + 1] = frames[index];
      frames[index] = tmp;
      haptics.light();
      this.setData({ frames });
    },

    onRemoveFrame(e) {
      const index = Number(e.currentTarget.dataset.index);
      const target = this.data.frames[index];
      const doRemove = () => {
        const frames = this.data.frames.slice();
        frames.splice(index, 1);
        this.setData({ frames: frames.length ? frames : [blankFrame()] });
      };
      const hasContent =
        target &&
        (target.title || target.description || target.checklistText || target.sampleFileId);
      if (hasContent && typeof wx !== 'undefined' && typeof wx.showModal === 'function') {
        wx.showModal({
          title: '删除关键画面',
          content: '确认删除「关键画面 ' + (index + 1) + '」？已填内容及样片引用将移除。',
          confirmText: '删除',
          cancelText: '取消',
          success: (r) => {
            if (r && r.confirm) doRemove();
          }
        });
        return;
      }
      doRemove();
    },

    onPickSample(e) {
      const index = Number(e.currentTarget.dataset.index);
      const that = this;
      wx.chooseMedia({
        count: 1,
        mediaType: ['image'],
        success: async (res) => {
          const file = res.tempFiles && res.tempFiles[0];
          if (!file) return;
          wx.showLoading({ title: '上传样片…' });
          try {
            const fileId = await guidanceSvc.uploadSample(file.tempFilePath);
            that.setData({ ['frames[' + index + '].sampleFileId']: fileId });
            haptics.light();
            wx.showToast({ title: '样片已上传', icon: 'success' });
          } catch (err) {
            wx.showToast({ title: '上传失败，请重试', icon: 'none' });
          } finally {
            wx.hideLoading();
          }
        }
      });
    },

    async onSave() {
      if (this.data.saving) return;
      const d = this.data;
      const type = d.types[d.typeIndex];
      if (!type) {
        wx.showToast({ title: '请先选择指导类型', icon: 'none' });
        return;
      }
      const name = (d.name || '').trim();
      if (!name) {
        wx.showToast({ title: '请输入模板名称', icon: 'none' });
        return;
      }
      const frames = d.frames.map(frameToApi);
      if (frames.some((f) => !f.title || !f.description || !f.checklistItems.length)) {
        wx.showToast({ title: '每个画面需填写名称、说明和自查条目', icon: 'none' });
        return;
      }
      this.setData({ saving: true });
      try {
        await guidanceSvc.saveTemplate({
          templateId: d.editingId || null,
          typeId: type._id,
          name,
          frames
        });
        haptics.medium();
        wx.showToast({ title: '模板已保存', icon: 'success' });
        this.setData({ editing: false, editingId: '', name: '', frames: [blankFrame()] });
        this.loadTemplates(type._id);
      } catch (e) {
        wx.showToast({ title: friendly(e.code), icon: 'none' });
      } finally {
        this.setData({ saving: false });
      }
    },

    async onEnable(e) {
      const id = e.currentTarget.dataset.id;
      try {
        await guidanceSvc.enableTemplate(id);
        haptics.medium();
        wx.showToast({ title: '已启用', icon: 'success' });
        const type = this.data.types[this.data.typeIndex];
        if (type) this.loadTemplates(type._id);
      } catch (err) {
        wx.showToast({ title: friendly(err.code), icon: 'none' });
      }
    },

    async onDisable(e) {
      const id = e.currentTarget.dataset.id;
      try {
        await guidanceSvc.disableTemplate(id);
        haptics.light();
        wx.showToast({ title: '已停用', icon: 'success' });
        const type = this.data.types[this.data.typeIndex];
        if (type) this.loadTemplates(type._id);
      } catch (err) {
        wx.showToast({ title: friendly(err.code), icon: 'none' });
      }
    }
  })
);
