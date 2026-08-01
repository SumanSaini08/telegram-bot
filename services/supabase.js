// ==========================================================
// Supabase se data padhna/likhna
// - Group config
// - Schedules
// - Chat memory (har user ki last 3 din ki baatcheet)
// ==========================================================
const { createClient } = require('@supabase/supabase-js');

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_KEY
);

const HISTORY_DAYS = 3; // kitne din tak purani baatein yaad rakhni hain
const HISTORY_LIMIT = 20; // ek baar me kitne purane messages AI ko dikhane hain

// ---- Group Config ----
async function loadConfig() {
  const { data, error } = await supabase
    .from('bot_config')
    .select('*')
    .eq('id', 1)
    .single();

  if (error) {
    console.error('⚠️ Config load karte waqt error:', error.message);
    return { groupId: null, groupTitle: null };
  }
  return { groupId: data.group_id, groupTitle: data.group_title };
}

async function saveConfig(groupId, groupTitle) {
  const { error } = await supabase
    .from('bot_config')
    .upsert({ id: 1, group_id: String(groupId), group_title: groupTitle });

  if (error) console.error('⚠️ Config save karte waqt error:', error.message);
}

// ---- Schedules ----
async function loadSchedules() {
  const { data, error } = await supabase.from('schedules').select('*');

  if (error) {
    console.error('⚠️ Schedules load karte waqt error:', error.message);
    return [];
  }

  return data.map((s) => ({
    id: s.id,
    cronExpr: s.cron_expr,
    message: s.message,
    chatId: s.chat_id,
  }));
}

async function insertSchedule(schedule) {
  const { error } = await supabase.from('schedules').insert({
    id: schedule.id,
    cron_expr: schedule.cronExpr,
    message: schedule.message,
    chat_id: String(schedule.chatId),
  });
  if (error) console.error('⚠️ Schedule save karte waqt error:', error.message);
}

async function deleteScheduleDB(id) {
  const { error } = await supabase.from('schedules').delete().eq('id', id);
  if (error) console.error('⚠️ Schedule delete karte waqt error:', error.message);
}

// ---- Chat Memory (3 din tak yaad rakhna) ----

// Kisi user ki pichli baatcheet (sirf last 3 din ki) load karna
async function loadRecentHistory(userId) {
  const cutoff = new Date(Date.now() - HISTORY_DAYS * 24 * 60 * 60 * 1000).toISOString();

  // Sabse nayi messages pehle nikalo (descending), limit lagao,
  // phir chronological order me wapas sort karo (taaki AI ko sahi
  // sequence me dikhe). Pehle "ascending + limit" galat tha - usse
  // sabse PURANI messages milti thi, nayi nahi.
  const { data, error } = await supabase
    .from('chat_history')
    .select('role, message, created_at')
    .eq('user_id', String(userId))
    .gte('created_at', cutoff)
    .order('created_at', { ascending: false })
    .limit(HISTORY_LIMIT);

  if (error) {
    console.error('⚠️ Chat history load karte waqt error:', error.message);
    return [];
  }

  return data.reverse().map((d) => ({ role: d.role, content: d.message }));
}

// Ek message (user ka ya bot ka) history me save karna
async function saveMessage(userId, chatId, role, message) {
  const { error } = await supabase.from('chat_history').insert({
    user_id: String(userId),
    chat_id: String(chatId),
    role,
    message,
  });
  if (error) console.error('⚠️ Message save karte waqt error:', error.message);
}

// 3 din se purane messages delete karna (table zyada bada na ho)
async function cleanupOldHistory() {
  const cutoff = new Date(Date.now() - HISTORY_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const { error } = await supabase.from('chat_history').delete().lt('created_at', cutoff);
  if (error) console.error('⚠️ Purani history delete karte waqt error:', error.message);
}

module.exports = {
  loadConfig,
  saveConfig,
  loadSchedules,
  insertSchedule,
  deleteScheduleDB,
  loadRecentHistory,
  saveMessage,
  cleanupOldHistory,
};