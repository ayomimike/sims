function recordUserAudit(db, { target, actor, action, changedFields }) {
  db.prepare(
    `INSERT INTO user_audit_log
       (target_user_id, target_name, actor_user_id, actor_name, action, changed_fields)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(
    target.user_id,
    target.name,
    actor.user_id,
    actor.name,
    action,
    JSON.stringify(changedFields),
  );
}

module.exports = { recordUserAudit };
