const http = require('http');

async function testRoute(path) {
  const options = {
    hostname: 'localhost',
    port: 5173,
    path: path,
    method: 'GET'
  };

  return new Promise((resolve, reject) => {
    const req = http.request(options, (res) => {
      let body = '';
      res.on('data', chunk => body += chunk);
      res.on('end', () => resolve({ status: res.statusCode, body: body.substring(0, 200) }));
    });
    req.on('error', reject);
    req.end();
  });
}

async function runTests() {
  console.log('Testing /__sb__/health:', await testRoute('/__sb__/health'));
  console.log('Testing /__sb__/storage/list:', await testRoute('/__sb__/storage/list'));
  console.log('Testing /__sb__/storage/test:', await testRoute('/__sb__/storage/test'));
  console.log('Testing /:', await testRoute('/'));
}

runTests().catch(e => console.error(e));