const net = require('node:net');
const connect = net.Socket.prototype.connect;
// Nếu guard hồi quy, probe vẫn không được phép mở kết nối thật.
net.Socket.prototype.connect = function (...args) {
  const options = Array.isArray(args[0]) ? args[0][0] : args[0];
  if (options && Number(options.port) === 4318) {
    process.exitCode = 88;
    throw new Error('Probe bypassed the fixture guard');
  }
  return connect.apply(this, args);
};
process.once('beforeExit', () => {
  const socket = new net.Socket();
  try {
    socket.connect({ host: '127.0.0.1', port: 4318 });
  } catch {
    // Mô phỏng exporter nuốt lỗi sau khi fixture đã in snapshot.
  } finally {
    socket.destroy();
  }
});
