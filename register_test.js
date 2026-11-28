const http = require('http');

async function register() {
  const data = JSON.stringify({
    username: 'testuser',
    password: 'testpass123',
    display: 'Test User',
    email: 'test@example.com'
  });
  
  const options = {
    hostname: 'localhost',
    port: 5173,
    path: '/__sb__/auth/register',
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(data)
    }
  };
  
  return new Promise((resolve, reject) => {
    const req = http.request(options, (res) => {
      let body = '';
      res.on('data', chunk => body += chunk);
      res.on('end', () => resolve({ status: res.statusCode, body }));
    });
    req.on('error', reject);
    req.write(data);
    req.end();
  });
}

register().then(r => console.log(r.status, r.body)).catch(e => console.error(e));