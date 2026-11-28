const http = require('http');

async function test() {
  // Test get user
  const getUser = await fetch('http://localhost:5173/__sb__/auth/me?username=testuser');
  console.log('GET /auth/me:', await getUser.json());
  
  // Test auth/users
  const getUsers = await fetch('http://localhost:5173/__sb__/auth/users');
  console.log('GET /auth/users:', await getUsers.json());
  
  // Test presence
  const presence = await fetch('http://localhost:5173/__sb__/presence');
  console.log('GET /presence:', await presence.json());
  
  // Test changes
  const changes = await fetch('http://localhost:5173/__sb__/changes?since=0');
  console.log('GET /changes:', await changes.json());
  
  // Test chat messages
  const chat = await fetch('http://localhost:5173/__sb__/chat/messages?username=testuser&with=kam');
  console.log('GET /chat/messages:', await chat.json());
  
  // Test user prefs
  const prefs = await fetch('http://localhost:5173/__sb__/user/prefs?username=testuser');
  console.log('GET /user/prefs:', await prefs.json());
  
  // Test user pane
  const pane = await fetch('http://localhost:5173/__sb__/user/pane?username=testuser');
  console.log('GET /user/pane:', await pane.json());
  
  // Test user balance
  const balance = await fetch('http://localhost:5173/__sb__/user/balance?username=testuser');
  console.log('GET /user/balance:', await balance.json());
  
  // Test bans
  const bans = await fetch('http://localhost:5173/__sb__/auth/bans');
  console.log('GET /auth/bans:', await bans.json());
  
  // Test mutes
  const mutes = await fetch('http://localhost:5173/__sb__/auth/mutes');
  console.log('GET /auth/mutes:', await mutes.json());
  
  // Test frozen
  const frozen = await fetch('http://localhost:5173/__sb__/auth/frozen/all');
  console.log('GET /auth/frozen/all:', await frozen.json());
  
  // Test slowmode
  const slowmode = await fetch('http://localhost:5173/__sb__/auth/slowmode/all');
  console.log('GET /auth/slowmode/all:', await slowmode.json());
  
  // Test warnings
  const warnings = await fetch('http://localhost:5173/__sb__/auth/warnings/testuser');
  console.log('GET /auth/warnings/testuser:', await warnings.json());
  
  // Test IP bans
  const ipbans = await fetch('http://localhost:5173/__sb__/ip-ban/list');
  console.log('GET /ip-ban/list:', await ipbans.json());
  
  // Test push
  const vapid = await fetch('http://localhost:5173/__sb__/push/vapid-public-key');
  console.log('GET /push/vapid-public-key:', await vapid.json());
  
  // Test maintenance
  const maintenance = await fetch('http://localhost:5173/__sb__/auth/maintenance');
  console.log('GET /auth/maintenance:', await maintenance.json());
}

test().catch(e => console.error(e));