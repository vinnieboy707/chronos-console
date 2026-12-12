'use strict';
async function selectHeartbeats(db) { return db.from('heartbeats').select('service,ts'); }
module.exports = { selectHeartbeats };
