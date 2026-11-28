const { getSql, isDbAvailable } = require('./db/client.js');
const sql = getSql();
async function test() {
  try {
    const result = await sql`SELECT * FROM chat_messages LIMIT 1`;
    console.log('Result:', result);
  } catch (e) {
    console.error('Error:', e.message);
  }
}
test();