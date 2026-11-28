const http = require('http');

async function testUpload() {
  const data = JSON.stringify({
    key: 'test.txt',
    body: 'Hello World!',
    contentType: 'text/plain'
  });

  const options = {
    hostname: 'localhost',
    port: 5173,
    path: '/__sb__/storage/upload',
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

testUpload().then(r => console.log(r.status, r.body)).catch(e => console.error(e));