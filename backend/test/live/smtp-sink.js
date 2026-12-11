// Local SMTP sink for QA only. It accepts mail and keeps the last 20 messages.
// Ports: 2525 (SMTP), 2526 (HTTP read API for test assertions).
// Run: node test/live/smtp-sink.js
const net = require('node:net');
const http = require('node:http');

const messages = [];

const server = net.createServer((socket) => {
  socket.write('220 localhost QA SMTP sink\r\n');
  let buffer = '';
  let inData = false;
  let current = '';

  socket.on('data', (chunk) => {
    buffer += chunk.toString('utf8');
    let index;
    while ((index = buffer.indexOf('\r\n')) >= 0) {
      const line = buffer.slice(0, index);
      buffer = buffer.slice(index + 2);

      if (inData) {
        if (line === '.') {
          inData = false;
          messages.unshift({ at: new Date().toISOString(), raw: current });
          if (messages.length > 20) messages.pop();
          current = '';
          socket.write('250 OK queued\r\n');
        } else {
          current += line + '\n';
        }
        continue;
      }

      const command = line.slice(0, 4).toUpperCase();
      if (command === 'EHLO' || command === 'HELO') {
        socket.write('250-localhost\r\n250 SIZE 10485760\r\n');
      } else if (command === 'DATA') {
        inData = true;
        socket.write('354 End data with <CR><LF>.<CR><LF>\r\n');
      } else if (command === 'QUIT') {
        socket.write('221 Bye\r\n');
        socket.end();
      } else if (command === 'RSET' || command === 'NOOP') {
        socket.write('250 OK\r\n');
      } else {
        socket.write('250 OK\r\n');
      }
    }
  });
  socket.on('error', () => {});
});

server.listen(2525, '127.0.0.1', () => console.log('QA SMTP sink listening on 127.0.0.1:2525'));

http.createServer((req, res) => {
  if (req.url && req.url.startsWith('/messages')) {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(messages));
    return;
  }
  res.writeHead(404).end();
}).listen(2526, '127.0.0.1', () => console.log('QA mail read API on http://127.0.0.1:2526/messages'));
