/**
 * guidance 云函数前端封装（CR-001）。
 * 只做调用、解包与云存储上传；权限与状态由云函数拒绝。
 */

const { callFunction } = require('./cloud');

function createType(name) {
  return callFunction('guidance', 'guidance.createType', { name });
}

function listTypes(filter) {
  return callFunction('guidance', 'guidance.listTypes', { filter });
}

function saveTemplate(payload) {
  return callFunction('guidance', 'guidance.saveTemplate', payload);
}

function listTemplates(filter) {
  return callFunction('guidance', 'guidance.listTemplates', { filter });
}

function enableTemplate(templateId) {
  return callFunction('guidance', 'guidance.enableTemplate', { templateId });
}

function disableTemplate(templateId) {
  return callFunction('guidance', 'guidance.disableTemplate', { templateId });
}

function taskGuidance(taskId) {
  return callFunction('guidance', 'guidance.taskGuidance', { taskId });
}

function setCheck(taskId, itemId, checked) {
  return callFunction('guidance', 'guidance.setCheck', { taskId, itemId, checked });
}

/** 上传真实样片到云存储，返回 fileId；不做自动鉴真。 */
function uploadSample(filePath) {
  const suffix = (filePath || '').split('.').pop() || 'jpg';
  const cloudPath =
    'guidance/' + Date.now() + '-' + Math.floor(Math.random() * 100000) + '.' + suffix;
  return wx.cloud.uploadFile({ cloudPath, filePath }).then((res) => res.fileID);
}

module.exports = {
  createType,
  listTypes,
  saveTemplate,
  listTemplates,
  enableTemplate,
  disableTemplate,
  taskGuidance,
  setCheck,
  uploadSample
};
