const { ROLES } = require('./constants');

const OWNER_CONFIG_ID = 'firstAdminInitialized';

/** Only the initialized project owner retains the privileged admin role. */
async function effectiveRoles(store, member) {
  const roles = Array.isArray(member.roles) ? member.roles.slice() : [];
  if (roles.indexOf(ROLES.ADMIN) < 0) return roles;
  const config = await store.get('configs', OWNER_CONFIG_ID);
  const ownerId = config && config.value && config.value.memberId;
  return roles.filter((role) => role !== ROLES.ADMIN || member._id === ownerId);
}

function capabilitiesFor(roles) {
  const has = (role) => roles.indexOf(role) >= 0;
  const admin = has(ROLES.ADMIN);
  const office = has(ROLES.ADMIN_DEPARTMENT);
  const director = has(ROLES.IMAGE_DIRECTOR);
  const staff = has(ROLES.IMAGE_STAFF);
  return {
    manageMembers: admin,
    manageActivities: office,
    reviewActivities: director,
    manageTasks: director,
    maintainGuidance: director,
    executeTasks: staff,
    reviewDeliverables: director,
    viewActivities: office || director,
    viewTasks: office || director || staff,
    viewDelivery: director || staff,
    viewStats: office || director || staff,
    viewBusinessStats: office || director,
    viewNotifications: admin || office || director || staff
  };
}

function toProfile(member, roles) {
  return {
    memberId: member._id,
    name: member.name || '',
    department: member.department || '',
    roles: roles.slice(),
    capabilities: capabilitiesFor(roles)
  };
}

module.exports = { OWNER_CONFIG_ID, effectiveRoles, capabilitiesFor, toProfile };
